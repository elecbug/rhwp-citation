import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { HwpDocument } from '@rhwp/core'
import { readBody } from '../src/hwp.ts'
import { core } from './engine.mjs'

// Generate the input with the released core, as an independent HWP producer.
function fixture(format, fill) {
  const doc = HwpDocument.createEmpty()
  try {
    doc.createBlankDocument()
    const count = fill(doc)
    doc.insertParagraph(0, count)
    doc.insertText(0, count, 0, '\\references{refs/paper.bib}')
    return format === 'hwp' ? doc.exportHwp() : doc.exportHwpx()
  } finally {
    doc.free()
  }
}

const equations = [
  ['x^2 + y^2 = 25', 'HYhwpEQ'],
  ['alpha + beta = gamma', 'HancomEQN'],
  ['sum _{i=1} ^n x_i', 'HancomEQN'],
  ['prod _{i=1} ^n i', 'HancomEQN'],
  ['REL rarrow {abc} {xyz}', 'HancomEQN'],
]

function math(doc) {
  doc.insertText(0, 0, 0, '수식 \\cite{lee2025}')
  for (const [index, [script, fontName]] of equations.entries()) {
    const p = index + 1
    doc.insertParagraph(0, p)
    const { controlIdx } = JSON.parse(doc.insertEquation(0, p, 0, script, 1800, 0))
    doc.setEquationProperties(0, p, controlIdx, 0xffffffff, 0xffffffff, JSON.stringify({ fontName }))
  }
  return equations.length + 1
}

function checkScripts(doc) {
  for (const [index, expected] of equations.entries()) {
    const props = JSON.parse(doc.getEquationProperties(0, index + 1, 0, 0xffffffff, 0xffffffff))
    assert.deepEqual([props.script, props.fontName], expected)
  }
}

const cases = [
  { count: 105, height: 6500, anchors: [7, 21, 45, 63], repeats: 0 },
  { count: 105, height: 25500, anchors: [7, 21, 45, 63], repeats: 0 },
  { count: 28, height: 25500, anchors: [1, 7, 15, 20], repeats: 1 },
  { count: 5, height: 11800, anchors: [1, 3], repeats: 11, offset: 2000 },
  { count: 105, height: 25500, anchors: [7, 21, 45, 63], repeats: 0, blank: true, offset: 4444 },
  { count: 105, height: 6500, anchors: [7, 21, 45, 63], repeats: 0, width: 41000, relative: 'Page' },
  { count: 28, height: 15300, anchors: [9, 17, 24], repeats: 1, relative: 'Paper' },
  { count: 28, height: 25500, anchors: [1, 7, 15, 20], repeats: 1, wrap: 'Square' },
  { count: 120, height: 11800, anchors: [7, 21, 45, 63], repeats: 0, columnCount: 3, mathAt: [4, 24, 43, 62, 83] },
]

function columns(doc, config) {
  const { count, height, anchors, repeats, offset = 0, blank, width = 11000, relative = 'Column', wrap = 'TopAndBottom' } = config
  const figure = createCanvas(16, 12)
  figure.getContext('2d').fillRect(0, 0, 16, 12)
  const image = figure.toBuffer('image/png')
  const sentence = '한글 문서의 그림과 수식을 포함한 다단 본문을 편집하고 있다. 긴 글에서는 문서 내용이 단 아래로 벗어나지 않고 다음 단이나 새로운 쪽으로 자연스럽게 넘어가야 한다. '
  doc.setColumnDef(0, config.columnCount ?? 2, 0, 1, 1500)
  doc.beginBatch()
  for (let i = 0; i < count; i++) {
    if (i) doc.insertParagraph(0, i)
    const label = `[${String(i).padStart(2, '0')}] `
    const text = repeats ? (label + sentence).repeat(repeats) : label + '다음 문단이다.'
    if (!blank || !anchors.includes(i)) doc.insertText(0, i, 0, text + (i % 5 ? '' : ' 참조 \\cite{lee2025}.'))
    if (config.mathAt?.includes(i)) doc.insertEquation(0, i, 0, 'sum _{i=1} ^n x_i', 1200, 0)
    if (anchors.includes(i)) {
      const { controlIdx } = JSON.parse(doc.insertPicture(0, i, 0, '', image, width, height, 16, 12, 'png', '그림'))
      doc.setPictureProperties(0, i, controlIdx, JSON.stringify({
        treatAsChar: false, textWrap: wrap, vertRelTo: 'Para', horzRelTo: relative,
        vertAlign: 'Top', horzAlign: 'Left', vertOffset: offset, horzOffset: 0, allowOverlap: false,
      }))
    }
  }
  doc.endBatch()
  return count
}

// The last equation has z under its arrow. The stored line boxes alone do not
// reveal when the painter moves that label onto the bibliography below it.
function checkSubscript(doc, fraction) {
  const page = JSON.parse(doc.getPageRenderTree(0))
  const body = page.children.find(n => n.type === 'Body')
  const line = body.children.flatMap(c => c.children).find(n => n.type === 'TextLine' && n.pi === equations.length + 1)
  const bottom = fraction * page.bbox.h
  assert.ok(bottom > 0 && bottom < line.bbox.y, '화살표 아래 첨자와 참고문헌 겹침')
}

async function checkPrint(page, doc) {
  const svg = doc.renderPageSvgWithProfile(0, 'print')
  assert.doesNotMatch(svg, /[\ue000-\uf8ff\ufffd□]/u)
  const clear = await page.evaluate(svg => {
    const tree = new DOMParser().parseFromString(svg, 'image/svg+xml')
    const sum = [...tree.querySelectorAll('text')].find(t => t.textContent === '∑')
    if (!sum) throw new Error('인쇄 수식에서 합 기호 누락')
    const runs = [...sum.parentNode.querySelectorAll('text')]
    const ctx = document.createElement('canvas').getContext('2d')
    function ink(symbol) {
      const node = runs.find(t => t.textContent === symbol)
      if (!node) throw new Error('인쇄 수식에서 글자 누락 ' + symbol)
      const baseline = Number(node.getAttribute('y')) + (node.transform.baseVal.consolidate()?.matrix.f ?? 0)
      ctx.font = node.getAttribute('font-size') + 'px "Latin Modern Math"'
      const m = ctx.measureText(symbol)
      return { top: baseline - m.actualBoundingBoxAscent, bottom: baseline + m.actualBoundingBoxDescent }
    }
    const op = ink('∑')
    return ink('n').bottom < op.top && ink('1').top > op.bottom
  }, svg)
  assert.ok(clear, '인쇄 수식의 합 기호와 첨자 겹침')
}

// Check physical positions as well as content. Clipping, dropping a paragraph
// or moving a picture to the end of a split paragraph must not hide overflow.
function checkColumns(doc, { anchors, wrap, columnCount = 2, mathAt = [] }) {
  const [bodyText] = readBody(doc)
  const rendered = Array(bodyText.length).fill('')
  const pictures = []
  const mathLines = []
  let foundColumns = false
  assert.ok(doc.pageCount() > 1)
  for (let i = 0; i < doc.pageCount(); i++) {
    const page = JSON.parse(doc.getPageRenderTree(i))
    const body = page.children.find(n => n.type === 'Body')
    const bottom = body.bbox.y + body.bbox.h
    const columns = body.children.filter(n => n.type === 'Column')
    if (columns.length === columnCount) foundColumns = true
    const images = columns.flatMap(c => c.children.filter(n => n.type === 'Image'))
    for (const { bbox, pi } of images) {
      assert.ok(bbox.y >= body.bbox.y - 0.5 && bbox.y + bbox.h <= bottom + 0.5, `그림 ${pi} 단 이탈`)
      pictures.push(pi)
    }
    for (const column of columns) {
      for (const line of column.children.filter(n => n.type === 'TextLine')) {
        const runs = line.children ?? []
        const text = runs.map(run => run.text ?? '').join('')
        const math = runs.filter(n => n.type === 'Equation')
        if (!text.trim() && !math.length) continue
        const { bbox, pi } = line
        for (const { bbox: box } of math) {
          assert.ok(box.y >= body.bbox.y - 0.5 && box.y + box.h <= bottom + 0.5, `수식 ${pi} 단 이탈`)
          mathLines.push(pi)
        }
        assert.ok(bbox.y >= body.bbox.y - 0.5 && bbox.y + bbox.h <= bottom + 0.5, `${i + 1}쪽 문단 ${pi} 단 이탈`)
        for (const { bbox: box } of images) {
          if (wrap === 'Square' || bbox.x >= box.x + box.w - 0.5 || bbox.x + bbox.w <= box.x + 0.5) continue
          assert.ok(bbox.y >= box.y + box.h - 0.5 || bbox.y + bbox.h <= box.y + 0.5, `${pi} 그림 겹침`)
        }
        rendered[pi] += text
      }
    }
  }
  assert.ok(foundColumns)
  assert.deepEqual(mathLines, mathAt)
  assert.deepEqual(pictures, anchors)
  const compact = t => t.replace(/\s/g, '')
  assert.deepEqual(rendered.map(compact), bodyText.map(compact))
}

export async function testLayout({ page, directory, dir, select, click, ready, save, add }) {
  const assets = join(directory, 'ui/assets')
  const files = readdirSync(assets).filter(name => /^rhwp_bg-.*\.wasm$/.test(name))
  assert.equal(files.length, 1)
  const module = readFileSync(join(assets, files[0]))
  assert.ok(module.equals(readFileSync(join(core, 'rhwp_bg.wasm'))))
  const engine = await import(pathToFileURL(join(core, 'rhwp.js')).href)
  engine.initSync({ module })

  // Observe what Chromium actually draws, including private-use characters.
  await page.evaluate(() => {
    const paint = CanvasRenderingContext2D.prototype.fillText
    window.equationPaint = { edit: '', preview: '' }
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.width > 140 && (/Math|EQN|hwpEQ/i.test(this.font) || /[\ue000-\uf8ff]/u.test(text))) {
        const view = this.canvas.closest('#cit-pages') ? 'preview' : 'edit'
        window.equationPaint[view] += text
        if (view === 'preview' && text === 'z') {
          const y = args[1] + this.measureText(text).actualBoundingBoxDescent
          window.subscriptBottom = this.getTransform().transformPoint({ x: args[0], y }).y / this.canvas.height
        }
      }
      return paint.call(this, text, ...args)
    }
  })

  for (const format of ['hwp', 'hwpx']) {
    for (const [i, config] of [null, ...cases].entries()) {
      const name = `조판-${i}.${format}`
      const source = join(dir, name)
      const output = join(dir, `조판-${i}.compiled.${format}`)
      const bytes = fixture(format, doc => config ? columns(doc, config) : math(doc))
      writeFileSync(source, bytes)
      if (!config) await page.evaluate(() => {
        window.equationPaint = { edit: '', preview: '' }
        window.subscriptBottom = 0
      })
      await select('open', source)
      await click('#cit-open')
      await page.waitForFunction(name => document.getElementById('cit-name').innerText === name, name)
      await ready('참고문헌 1편')
      let edited
      if (!config) {
        await click('[data-view="split"]')
        await page.waitForFunction(() => Object.values(window.equationPaint).every(text => text.includes('z')))
        for (const text of Object.values(await page.evaluate(() => window.equationPaint))) {
          assert.doesNotMatch(text, /[\ue000-\uf8ff\ufffd□]/u)
          for (const ch of 'xyz2+=5αβγ∑∏→') assert.ok(text.includes(ch), `수식 문자 ${ch} 누락`)
        }
        const copy = join(dir, '수식-원본.' + format)
        await save('save', copy)
        assert.ok(readFileSync(copy).equals(bytes))
      } else if (config.mathAt) {
        // Force an editor export as well as a fresh layout of the compiled file.
        await page.locator('#cit-pages button').first().click()
        await add('park2021')
        await ready('참고문헌 2편')
        edited = join(dir, '다단-수정.' + format)
        await save('save', edited)
        await ready('참고문헌 2편')
      }
      await save('output', output)
      assert.ok(readFileSync(source).equals(bytes))
      for (const file of edited ? [source, edited, output] : [source, output]) {
        const doc = new engine.HwpDocument(readFileSync(file))
        try {
          if (config) {
            checkColumns(doc, config)
            if (file === edited) assert.ok(readBody(doc)[0][0].includes('\\cite{park2021}'))
          } else {
            checkScripts(doc)
            if (file === output) {
              checkSubscript(doc, await page.evaluate(() => window.subscriptBottom))
              await checkPrint(page, doc)
            }
          }
        } finally {
          doc.free()
        }
      }
    }
    console.log('OK', format.toUpperCase(), '원본·미리보기 수식 표시와 수식 보존, 다단 그림과 본문 경계')
  }
}
