import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { HwpDocument } from '@rhwp/core'
import { bibtexWarnings, bstNames, classicBibtex } from '../../src/bibtex-cli.ts'
import { parseBib } from '../../src/bibtex.ts'
import { compileText, utf8, type CompileOptions } from '../../src/compiler.ts'
import { compileHwp } from '../../src/hwp.ts'
import { citeCommand } from '../../src/markers.ts'
import { initRhwp } from '../../src/node.ts'
import { styles, styleNames, type Style } from '../../src/styles.ts'
import { letters, normalize, renderLatex } from './render.ts'

const counterparts: Record<Style, string> = {
  numeric: 'vancouver', vancouver: 'vancouver', ieee: 'IEEEtran',
  apa: 'apa', chicago: 'chicago', harvard: 'agsm', mla: 'mla',
}
const { values } = parseArgs({ options: { bib: { type: 'string' }, out: { type: 'string' } } })
const out = resolve(values.out ?? (values.bib ? '.tmp/latex-audit' : '.tmp/latex-fixtures'))
const fixtures = ['examples/refs/paper.bib', 'examples/refs/academic.bib', 'test/fixtures/standard.bib']
const bib = (values.bib ? [values.bib] : fixtures).map(file => utf8(readFileSync(file), file)).join('\n')
const source = values.bib ? basename(values.bib) : '예제와 표준 유형 테스트'
const keys = [...parseBib(bib).keys()]
const draft = [...keys.map(key => citeCommand([key])), '\\references{refs.bib}']

function manuscripts() {
  initRhwp()
  const doc = HwpDocument.createEmpty()
  try {
    doc.createBlankDocument()
    for (const [i, line] of draft.entries()) {
      if (i) doc.insertParagraph(0, i)
      doc.insertText(0, i, 0, line)
    }
    return [doc.exportHwp(), doc.exportHwpx()]
  } finally {
    doc.free()
  }
}

const inputs = manuscripts()
function compile(style: Style, bst?: string) {
  const options: CompileOptions = { fonting: true, bibtex: bst ? classicBibtex(bst) : undefined }
  const read = () => bib
  const plan = compileText(draft.join('\n'), read, style, options)
  assert.deepEqual(plan.referenceKeys.toSorted(), keys.toSorted())
  // compileHwp reopens each exported file and verifies every paragraph
  // and the endpoints of every character format applied to the manuscript.
  for (const bytes of inputs) {
    const saved = compileHwp(bytes, read, style, options)
    assert.deepEqual(saved.referenceKeys, plan.referenceKeys)
    assert.deepEqual(saved.output, plan.output)
    assert.deepEqual(saved.fontRuns, plan.fontRuns)
  }
  if (bst) {
    for (const [i, key] of keys.entries()) {
      const n = plan.referenceKeys.indexOf(key) + 1
      assert.equal(plan.edits[i].replacement, style === 'vancouver' ? `(${n})` : `[${n}]`)
    }
  }
  return plan
}

function compare(latex: ReturnType<typeof renderLatex>, style: Style, bst?: string) {
  const plan = compile(style, bst)
  const strict = bst ? undefined : compileText(draft.join('\n'), () => bib, style, { strictCsl: true })
  const unmodified = new Map(strict?.referenceKeys.map((key, i) => [key, strict.references[i]]))
  const rows = plan.referenceKeys.map((key, i) => {
    const ref = latex.entries.get(key)!
    const text = plan.references[i]
    const runs = plan.fontRuns.filter(run => run.paragraph === plan.marker.paragraph + i)
      .map(({ start, end, props }) => ({ start, end, props }))
    function decorated(kind: 'bold' | 'italic') {
      return letters(runs.filter(run => run.props[kind])
        .map(run => Array.from(text).slice(run.start, run.end).join('')).join(''))
    }
    const fontsEqual = bst ? decorated('italic') === ref.fonts.italic && decorated('bold') === ref.fonts.bold : undefined
    const same = normalize(text) === ref.text
    return { key, text, runs, strict: unmodified.get(key), latex: ref.text, latexNumber: ref.position,
      number: i + 1, same, fontsEqual }
  })
  const matches = rows.filter(r => r.same).length
  const problems = bst
    ? rows.filter(r => !r.same || !r.fontsEqual || r.number !== r.latexNumber).map(r => r.key)
    : []
  const label = bst ? bst + '.bst' : styles[style].label
  console.log(`${label} · ${rows.length}편 · 텍스트 일치 ${matches}편 · HWP/HWPX 재검증 완료`)
  if (problems.length) {
    console.error(`${label} 대조 실패  ${problems.join(', ')}`)
    process.exitCode = 1
  }
  const warnings = bst ? [...latex.warnings, ...bibtexWarnings(plan.referenceKeys, plan.library)] : latex.warnings
  return { label, bst: !!bst, style, latex: latex.style, rows, warnings, problems }
}

mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'rhwp-latex-'))
try {
  const cases = []
  const engines = new Set([...bstNames, ...Object.values(counterparts)])
  for (const name of engines) {
    console.log(`LuaLaTeX · ${name}`)
    const rendered = renderLatex(work, out, bib, name, keys)
    if (bstNames.includes(name)) cases.push(compare(rendered, name === 'vancouver' ? 'vancouver' : 'ieee', name))
    for (const style of styleNames) {
      if (counterparts[style] === name) cases.push(compare(rendered, style))
    }
  }
  const data = { source, sha256: createHash('sha256').update(bib).digest('hex'), count: keys.length, cases }
  const template = readFileSync(new URL('report.html', import.meta.url), 'utf8')
  const json = JSON.stringify(data)
  writeFileSync(join(out, 'results.json'), json)
  writeFileSync(join(out, 'index.html'), template.replace('<!--DATA-->', () => json.replaceAll('<', '\\u003c')))
  console.log(`보고서  ${join(out, 'index.html')}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
