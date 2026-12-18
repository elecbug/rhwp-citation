import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HwpDocument } from '@rhwp/core'
import { readBody } from '../src/hwp.ts'
import { charCount, scan } from '../src/markers.ts'

// Exercise the actual handles. Pane changes must not become document edits.
export async function checkPanes({ page, click, ready, dirty }) {
  const split = page.locator('#cit-splitter')
  const library = page.locator('#cit-library-splitter')
  const compact = page.locator('#cit-compact')
  const widths = () => page.evaluate(() =>
    ['studio-root', 'cit-preview', 'cit-panel'].map(id => document.getElementById(id).offsetWidth))
  const scrollTop = () => page.locator('#scroll-container').evaluate(el => el.scrollTop)
  async function drag(grip, dx) {
    const rect = await grip.boundingBox()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 5 })
    await page.mouse.up()
  }
  assert.ok(!await compact.isVisible() && !await split.isVisible())
  await click('[data-view=split]')
  assert.equal(await compact.getAttribute('aria-pressed'), 'true')
  assert.equal(await scrollTop(), 0)
  const [left, right, panel] = await widths()
  await drag(split, 48)
  assert.deepEqual(await widths(), [left + 48, right - 48, panel])
  await drag(library, -50)
  const adjusted = await widths()
  assert.equal(adjusted[2], panel + 50)
  assert.equal(await scrollTop(), 0)
  await click('#cit-toggle')
  assert.ok(!await library.isVisible())
  await click('#cit-toggle')
  assert.deepEqual(await widths(), adjusted)
  await click('#cit-compact')
  assert.equal(await dirty(), false)
  await page.reload()
  await ready('인용 5곳')
  await click('[data-view=split]')
  assert.equal(await compact.getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await widths(), adjusted)
  await click('#cit-compact')
  await library.press('Shift+ArrowRight')
  assert.equal((await widths())[2], panel + 2)
  await library.press('Enter')
  await split.press('ArrowLeft')
  assert.deepEqual(await widths(), [left + 36, right - 36, panel])
  await split.press('End')
  assert.equal((await widths())[1], 250)
  await split.press('Home')
  assert.equal((await widths())[0], 320)
  await split.dblclick()
  assert.deepEqual(await widths(), [left, right, panel])
  assert.equal(await scrollTop(), 0)
  await click('[data-view=edit]')
  assert.ok(!await split.isVisible())
  await drag(library, 25)
  assert.equal((await widths())[2], panel - 25)
  await click('[data-view=preview]')
  assert.equal((await widths())[2], panel - 25)
  await library.dblclick()
  assert.equal((await widths())[2], panel)
  assert.equal(await dirty(), false)
  console.log('OK 화면 분할선 드래그·키보드·초기화, 서지 접기와 너비·키 접기 설정 복원')
}

const key = 'lee2026' + 'AStudyOfLongCitationKeysInAcademicDocuments'.repeat(2)
const command = '\\cite{' + key + '}'
const locator = '₩cite[7-10]{전송2025}'
const group = '￦cite{TestEnglish,한글나}'
const labels = JSON.stringify({ [command]: '[1]', [locator]: '[2]', [group]: '[3+]' })
const shorten = s => s.replaceAll(command, '[1]').replaceAll(locator, '[2]').replaceAll(group, '[3+]')

function manuscript(lines, format, columns = 1) {
  const doc = HwpDocument.createEmpty()
  try {
    doc.createBlankDocument()
    if (columns > 1) doc.setColumnDef(0, columns, 0, 1, 1500)
    for (const [i, text] of lines.entries()) {
      if (i) doc.insertParagraph(0, i)
      if (text) doc.insertText(0, i, 0, text)
    }
    return format === 'hwp' ? doc.exportHwp() : doc.exportHwpx()
  } finally {
    doc.free()
  }
}

// Compare page/column/paragraph positions with a separate file in which
// the short labels are literal text, without going through our projection.
function positions(doc) {
  return Array.from({ length: doc.pageCount() }, (_, i) => {
    const tree = JSON.parse(doc.getPageRenderTree(i))
    const body = tree.children.find(n => n.type === 'Body')
    return body.children.filter(n => n.type === 'Column').map(column =>
      column.children.filter(n => n.type === 'TextLine').map(({ pi, bbox }) => {
        assert.ok(bbox.y >= body.bbox.y - 1 && bbox.y + bbox.h <= body.bbox.y + body.bbox.h + 1,
          `${i + 1}쪽 문단 ${pi}의 인용 편집 후 본문 영역 이탈`)
        return [pi, Math.round(bbox.y)]
      }))
  })
}

// The compiler replaces commands from the end, in a single edit batch.
// A continuous two-column document must not retain the original paragraph
// heights after saving, even when its page count already looks correct.
function checkConvertedLayout(engine, doc, format, paragraphs, reference) {
  const { citations } = scan([[...paragraphs, '\\references{paper.bib}']])
  doc.beginBatch()
  try {
    for (const { paragraph, offset, source } of citations.reverse()) {
      doc.replaceText(0, paragraph, offset, charCount(source), shorten(source))
    }
  } finally {
    doc.endBatch()
  }
  const copy = new engine.HwpDocument(format === 'hwp' ? doc.exportHwp() : doc.exportHwpx())
  try {
    assert.deepEqual(readBody(copy)[0], paragraphs.map(shorten))
    assert.deepEqual(positions(copy), positions(reference))
  } finally {
    copy.free()
  }
}

export function checkCitationLayout(engine) {
  const lines = [
    '😀 ' + command + ' 다음은 새 줄\n이어서 ' + command + ' 다음 글.',
    '', '여러 문헌 ' + group + '와 쪽 번호 ' + locator, command + locator + command + '연속',
    ...Array.from({ length: 55 }, (_, i) => '가'.repeat(i) + ' ' + command + ' 다음 ' + locator + ' 문구'),
  ]
  for (const format of ['hwp', 'hwpx']) for (const columns of [1, 2]) {
    const doc = new engine.HwpDocument(manuscript(lines, format, columns))
    const reference = new engine.HwpDocument(manuscript(lines.map(shorten), format, columns))
    try {
      const original = readBody(doc)
      const before = positions(doc)
      assert.ok(before.length > reference.pageCount())
      assert.equal(doc.setCitationLabels(labels), true)
      assert.equal(doc.setCitationLabels(labels), false)
      assert.deepEqual(positions(doc), positions(reference))
      for (const [i, text] of original[0].entries()) {
        const actual = JSON.parse(doc.getCursorRect(0, i, charCount(text)))
        const expected = JSON.parse(reference.getCursorRect(0, i, charCount(shorten(text))))
        assert.equal(actual.pageIndex, expected.pageIndex)
        assert.ok(Math.abs(actual.x - expected.x) < 2 && Math.abs(actual.y - expected.y) < 1)
        if (!text.includes(command)) continue
        const from = charCount(text.slice(0, text.indexOf(command)))
        const rects = JSON.parse(doc.getSelectionRects(0, i, from, i, from + charCount(command)))
        assert.equal(rects.length, 1)
        assert.ok(rects[0].width > 7 && rects[0].width < 35)
      }
      const saved = new HwpDocument(format === 'hwp' ? doc.exportHwp() : doc.exportHwpx())
      try {
        assert.deepEqual(readBody(saved), original)
      } finally {
        saved.free()
      }
      doc.setCitationLabels('{}')
      assert.deepEqual(positions(doc), before)
      checkConvertedLayout(engine, doc, format, original[0], reference)
    } finally {
      reference.free()
      doc.free()
    }
  }
  console.log('OK HWP·HWPX 1단과 2단에서 접은 키와 조판본의 줄·쪽 배치, 선택 폭과 내보낸 원문')
}

export async function checkCitationEditing(engine, { page, dir, select, click, ready, add, save }) {
  const file = join(dir, '접기.hwp')
  const saved = join(dir, '접기-수정.hwp')
  const second = '\\cite[5-6]{' + key + '}'
  const lines = [command + ' [1] ' + command + ' 뒤', second + ' 남김', command, '\\references{문헌.bib}']
  const bytes = manuscript(lines, 'hwp')
  writeFileSync(file, bytes)
  writeFileSync(join(dir, '문헌.bib'), readFileSync(join(dir, 'refs/paper.bib'), 'utf8').replaceAll('lee2025', key))
  await select('open', file)
  await click('#cit-open')
  await ready('인용 4곳')
  await click('[data-view=edit]')
  const doc = new engine.HwpDocument(bytes)
  try {
    doc.setCitationLabels(JSON.stringify({ [command]: '[1]', [second]: '[1]' }))
    const { width, height } = JSON.parse(doc.getPageInfo(0))
    const middle = async (paragraph, text) => {
      const [r] = JSON.parse(doc.getSelectionRects(0, paragraph, 0, paragraph, charCount(text)))
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const box = await page.locator('.document-page-canvas').first().boundingBox()
      const top = box.y + (r.y + r.height / 2) * box.height / height
      const viewport = await page.locator('#scroll-container').boundingBox()
      assert.ok(top > viewport.y && top < viewport.y + viewport.height, '첫 줄이 편집 영역 밖으로 밀려남')
      return [box.x + (r.x + r.width / 2) * box.width / width, top]
    }
    const selectFirst = async () => {
      await page.mouse.click(...await middle(0, command))
      await page.locator('#cit-tip code').filter({ hasText: command }).waitFor()
    }
    // Both ends of this drag fall in the middle of a folded label.
    await page.mouse.move(...await middle(0, command))
    await page.mouse.down()
    await page.mouse.move(...await middle(1, second), { steps: 6 })
    await page.mouse.up()
    await page.locator('#cit-tip code').filter({ hasText: command }).waitFor()
    await page.keyboard.press('Delete')
    await ready('인용 1곳')
    await page.keyboard.press('Control+z')
    await ready('인용 4곳')
    await selectFirst()
    await add('park2021')
    await ready('참고문헌 2편')
    await page.keyboard.press('Control+z')
    await ready('참고문헌 1편')
    await selectFirst()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Backspace')
    await ready('인용 3곳')
    await save('save', saved)
    const copy = new HwpDocument(readFileSync(saved))
    try {
      assert.deepEqual(readBody(copy)[0], [lines[0].slice(command.length), ...lines.slice(1)])
      assert.ok(readFileSync(file).equals(bytes))
    } finally {
      copy.free()
    }
  } finally {
    doc.free()
  }
  console.log('OK 원본의 접은 번호 클릭·교체·실행 취소·삭제, 직접 쓴 번호와 나머지 원문 보존')

  const typing = join(dir, '인용-입력.hwpx')
  const typed = join(dir, '인용-입력-수정.hwpx')
  const paragraphs = ['시작', ...Array(48).fill('본문 ' + command + ' 뒷부분'), lines.at(-1)]
  writeFileSync(typing, manuscript(paragraphs, 'hwpx', 2))
  await select('open', typing)
  await click('#cit-open')
  await ready('인용 48곳')
  await click('[data-view=split]')
  await page.locator('[aria-label="문서 편집 입력"]').first().focus()
  await page.keyboard.press('Control+Home')
  for (const [text, error] of [['임시 \\cite{', '문법'], ['leex}', '없는 키']]) {
    await page.keyboard.insertText(text)
    await page.locator('#cit-note').filter({ hasText: error }).waitFor()
    assert.match(await page.locator('#cit-note').innerText(), /직전 번호/)
    assert.equal(await page.locator('#cit-output').isDisabled(), true)
    assert.equal(await page.locator('#cit-pages button').count(), 0)
    assert.equal(await page.locator('#cit-pages figure').count(), 1)
    assert.match(await page.locator('#status-bar').innerText(), /^1\s*\/\s*1\s*쪽/)
  }
  await page.keyboard.press('ArrowLeft')
  await add('park2021')
  await ready('인용 49곳')
  assert.equal(await page.locator('#cit-pages button').count(), 49)
  await save('save', typed)
  const updated = new HwpDocument(readFileSync(typed))
  try {
    assert.deepEqual(readBody(updated)[0], ['임시 \\cite{park2021}시작', ...paragraphs.slice(1)])
  } finally {
    updated.free()
  }
  console.log('OK 2단 입력 중 기존 번호 유지, 오류 시 조판본 저장 차단과 완성 후 갱신')
}
