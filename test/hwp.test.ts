import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { HwpDocument } from '@rhwp/core'
import { unzipSync, zipSync } from 'fflate'
import { compileHwp, readBody } from '../src/hwp.ts'
import { initRhwp } from '../src/node.ts'
import { refreshPreview } from '../src/preview.ts'

initRhwp()

const bib = '@book{a,title="A",author="Kim, M",year=2001} @book{b,title="B",author="Park, S",year=2023}'
const marker = '\\references{works.bib}'

function manuscript(lines: string[]) {
  const doc = HwpDocument.createEmpty()
  doc.createBlankDocument()
  for (const [i, line] of lines.entries()) {
    if (i) doc.insertParagraph(0, i)
    if (line) doc.insertText(0, i, 0, line)
  }
  return doc
}

for (const format of ['hwp', 'hwpx']) {
  test(`${format} 실제 파일을 다시 열어 참고문헌 문단·내어쓰기와 부록을 확인한다`, () => {
    const src = readFileSync(new URL(`../examples/paper.${format}`, import.meta.url))
    const before = Buffer.from(src)
    const original = new HwpDocument(src)
    const plan = compileHwp(src, path => readFileSync(new URL(`../examples/${path}`, import.meta.url), 'utf8'))
    const result = new HwpDocument(plan.bytes)
    try {
      assert.deepEqual(src, before)
      assert.equal(result.getSourceFormat(), format)
      assert.equal(plan.edits.length, 5)
      assert.equal(plan.references.length, 3)
      assert.deepEqual(plan.unused, ['park2021'])
      assert.deepEqual(readBody(result), plan.output)
      assert.match(plan.output[0][8], /\[1, 42–43쪽\].*\[3\]/)
      assert.equal(plan.output[0][15], '부록')
      assert.doesNotMatch(plan.output[0].join(''), /\\(?:references|cite)/)
      assert.deepEqual(JSON.parse(result.getFieldList()), [])
      const style = JSON.parse(original.getParaPropertiesAt(0, 11))
      assert.ok(style.indent < 0)
      for (const i of [11, 12, 13]) {
        assert.equal(JSON.parse(result.getParaPropertiesAt(0, i)).indent, style.indent)
      }
      assert.equal(result.getCharPropertiesAt(0, 15, 0), original.getCharPropertiesAt(0, 13, 0))
      assert.throws(() => compileHwp(plan.bytes, () => bib), /원고 파일/)
    } finally {
      original.free()
      result.free()
    }
  })

  test(`${format} IEEE 본문과 APA 목록을 별도 문단으로 저장한다`, () => {
    const src = readFileSync(new URL(`../examples/paper.${format}`, import.meta.url))
    const plan = compileHwp(src, path => readFileSync(new URL(`../examples/${path}`, import.meta.url), 'utf8'),
      { citation: 'ieee', bibliography: 'apa' })
    const result = new HwpDocument(plan.bytes)
    try {
      const [body] = readBody(result)
      assert.match(body[5], /\[1\], \[3\]/)
      assert.match(body[8], /\[1, pp\. 42–43\]/)
      assert.match(body[11], /^\[1\] 김연구\. \(2024b\)\. 한국어/)
      assert.match(body[12], /^\[2\] 김연구\. \(2024a\)\. 논문/)
      assert.match(body[13], /^\[3\] Lee, M\., & Park, J\. \(2025\)/)
      assert.equal(body[15], '부록')
    } finally {
      result.free()
    }
  })

  test(`${format} APA는 같은 문자열 중 학술지명·권과 책 제목을 기울이고 논문 제목은 보존한다`, () => {
    const title = '한글𠀋학회'
    const data = `@article{a,author={김연구},title={📕 ${title}},journal={${title}},volume=2,year=2024}
      @book{b,author={이연구},title={${title}},year=2025}`
    const doc = manuscript(['앞말 \\cite{a,b}', '참고문헌', marker, '부록'])
    try {
      const src = format === 'hwp' ? doc.exportHwp() : doc.exportHwpx()
      const style = { citation: 'ieee', bibliography: 'apa' } as const
      const plain = compileHwp(src, () => data, style)
      const styled = compileHwp(src, () => data, style, { fonting: true })
      const original = new HwpDocument(plain.bytes)
      const result = new HwpDocument(styled.bytes)
      try {
        const [body] = readBody(result)
        assert.deepEqual([body], readBody(original))
        assert.equal(styled.fontRuns.length, 3)
        assert.ok(body[2].lastIndexOf(title) > body[2].indexOf(title))
        const start = Array.from(body[2].slice(0, body[2].lastIndexOf(title))).length
        const end = start + Array.from(title).length
        const book = body[3].indexOf(title)
        const volume = Array.from(body[2].slice(0, body[2].lastIndexOf('2'))).length
        for (const [p, text] of body.entries()) {
          for (const offset of Array.from(text).keys()) {
            const before = JSON.parse(original.getCharPropertiesAt(0, p, offset))
            const after = JSON.parse(result.getCharPropertiesAt(0, p, offset))
            assert.equal(before.italic, false)
            const expected = (p === 2 && ((offset >= start && offset < end) || offset === volume)) ||
              (p === 3 && offset >= book && offset < book + Array.from(title).length)
            assert.equal(after.italic, expected, `${p}문단 ${offset}글자`)
            assert.equal(after.bold, before.bold)
          }
        }
      } finally {
        original.free()
        result.free()
      }
    } finally {
      doc.free()
    }
  })

  test(`${format} 한 문단의 여러 인용과 부록, note의 중첩 서식을 글자별로 확인한다`, () => {
    const data = String.raw`@book{a,author={Lee, A},title={Book Alpha},year=2025,
      note={\underline{revised \textbf{\emph{book}}} H\textsubscript{2}O x\textsuperscript{q}}}
      @book{b,author={Lee, A},title={Book Beta},year=2024}`
    const doc = manuscript(['①🪄 \\cite{a} and \\cite{b}', marker, '부록 \\cite{b}'])
    try {
      const src = format === 'hwp' ? doc.exportHwp() : doc.exportHwpx()
      const plan = compileHwp(src, () => data, 'mla', { fonting: true })
      const result = new HwpDocument(plan.bytes)
      try {
        const [body] = readBody(result)
        assert.equal(body[0], '①🪄 (Lee, Book Alpha) and (Lee, Book Beta)')
        assert.match(body[1], /revised book H2O xq\.$/)
        assert.equal(body[3], '부록 (Lee, Book Beta)')
        for (const [p, text] of body.entries()) {
          const selected = { italic: '', bold: '', underline: '', superscript: '', subscript: '' }
          for (const [i, ch] of Array.from(text).entries()) {
            const props = JSON.parse(result.getCharPropertiesAt(0, p, i))
            for (const key of Object.keys(selected) as (keyof typeof selected)[]) {
              if (props[key]) selected[key] += ch
            }
          }
          assert.deepEqual(selected, {
            italic: ['Book AlphaBook Beta', 'Book Alphabook', 'Book Beta', 'Book Beta'][p],
            bold: p === 1 ? 'book' : '', underline: p === 1 ? 'revised book' : '',
            superscript: p === 1 ? 'q' : '', subscript: p === 1 ? '2' : '',
          })
        }
      } finally {
        result.free()
      }
    } finally {
      doc.free()
    }
  })

  test(`${format} 이모지, 혼합 서식, 표, 두 구역, 표지 다음 인용까지 보존한다`, () => {
    const doc = manuscript(['🪄한글 \\cite{b} 뒤쪽', '가운데', marker, '부록 \\cite{a}'])
    try {
      doc.applyCharFormat(0, 0, 0, 3, '{"bold":true}')
      doc.applyCharFormat(0, 0, 6, 8, '{"italic":true}')
      doc.applyCharFormat(0, 0, 13, 15, '{"underline":true}')
      doc.createTable(0, 1, 0, 1, 1)
      doc.insertTextInCell(0, 1, 0, 0, 0, 0, '셀 내용')
      doc.splitSection(0, 3, 0)
      const source = format === 'hwp' ? doc.exportHwp() : doc.exportHwpx()
      const plan = compileHwp(source, () => bib)
      const result = new HwpDocument(plan.bytes)
      try {
        assert.equal(result.getSectionCount(), 2)
        assert.equal(result.getTextInCell(0, 1, 0, 0, 0, 0, 10), '셀 내용')
        assert.equal(plan.output[0][0], '🪄한글 [1] 뒤쪽')
        assert.equal(plan.output[1].at(-1), '부록 [2]')
        assert.ok(JSON.parse(result.getCharPropertiesAt(0, 0, 1)).bold)
        assert.ok(JSON.parse(result.getCharPropertiesAt(0, 0, 9)).underline)
      } finally {
        result.free()
      }
    } finally {
      doc.free()
    }
  })
}

test('표 안의 명령을 무시한 채 불완전한 중간본을 내보내지 않는다', () => {
  const doc = manuscript(['\\cite{a}', '', marker])
  try {
    doc.createTable(0, 1, 0, 1, 1)
    doc.insertTextInCell(0, 1, 0, 0, 0, 0, '\\cite{b}')
    assert.throws(() => compileHwp(doc.exportHwp(), () => bib), /표·글상자/)
  } finally {
    doc.free()
  }
})

test('실제 원화 기호로 입력한 명령과 일반 금액을 구분한다', () => {
  const doc = manuscript(['₩1,000과 ₩cite{a}, ￦cite{b}', '₩references{문헌.bib}'])
  try {
    const plan = compileHwp(doc.exportHwp(), () => bib)
    assert.equal(plan.output[0][0], '₩1,000과 [1], [2]')
  } finally {
    doc.free()
  }
})

test('다음 구역의 각주나 머리말에 남은 명령도 안내한다', () => {
  const doc = manuscript(['\\cite{a}', marker, '부록', '자료'])
  try {
    doc.splitSection(0, 2, 0)
    const { controlIdx } = JSON.parse(doc.insertFootnote(1, 1, 0))
    doc.insertTextInFootnote(1, 1, controlIdx, 0, 0, '\\cite{b}')
    assert.throws(() => compileHwp(doc.exportHwp(), () => bib), /2구역 각주/)
  } finally {
    doc.free()
  }
  const head = manuscript(['\\cite{a}', marker])
  try {
    head.createHeaderFooter(0, true, 0)
    head.insertTextInHeaderFooter(0, true, 0, 0, 0, '\\cite{b}')
    assert.throws(() => compileHwp(head.exportHwpx(), () => bib), /머리말/)
  } finally {
    head.free()
  }
})

test('한글 누름틀 내부의 표기를 무단 수정하지 않는다', () => {
  const doc = manuscript(['앞 ', marker])
  try {
    doc.insertClickHereField(0, 0, 2, '입력', '', '인용', true)
    doc.setFieldValueByName('인용', '\\cite{a}')
    assert.throws(() => compileHwp(doc.exportHwp(), () => bib), /필드/)
  } finally {
    doc.free()
  }
})

test('HWP PrvText의 원고 명령을 갱신하며 다른 바이트를 수정하지 않는다', () => {
  const src = readFileSync(new URL('../examples/paper.hwp', import.meta.url))
  const raw = new HwpDocument(src)
  try {
    const old = Buffer.from(readBody(raw)[0].filter(Boolean).join('\r\n') + '\r\n', 'utf16le')
    const start = src.indexOf(old)
    assert.ok(start > 0)
    const after = Buffer.from(refreshPreview(Buffer.from(src), 'hwp', [['수정 [1]']]))
    assert.deepEqual(after.subarray(0, start), src.subarray(0, start))
    assert.deepEqual(after.subarray(start + old.length), src.subarray(start + old.length))
    assert.equal(after.subarray(start, start + old.length).toString('utf16le').trim(), '수정 [1]')
    const compiled = compileHwp(src, () => readFileSync(new URL('../examples/refs/paper.bib', import.meta.url), 'utf8'))
    assert.equal(Buffer.from(compiled.bytes).indexOf('\\references{', 'utf16le'), -1)
    assert.equal(Buffer.from(compiled.bytes).indexOf('\\cite{', 'utf16le'), -1)
  } finally {
    raw.free()
  }
})

test('HWPX 압축 안에서는 미리보기 텍스트만 변경하고 mimetype을 맨 앞에 무압축으로 둔다', () => {
  const files = unzipSync(readFileSync(new URL('../examples/paper.hwpx', import.meta.url)))
  const name = 'Preview/PrvText.txt'
  files[name] = new TextEncoder().encode('원고 \\cite{김2024} ' + marker)
  const src = zipSync({ ...files, mimetype: [files.mimetype, { level: 0 }] })
  const updated = refreshPreview(src, 'hwpx', [['인용 [1]']])
  const output = unzipSync(updated)
  assert.equal(Object.keys(output)[0], 'mimetype')
  assert.equal(updated[8], 0)
  assert.equal(new TextDecoder().decode(output[name]), '인용 [1]\r\n')
  for (const path of Object.keys(files)) {
    if (path !== name) assert.deepEqual(output[path], files[path])
  }
  const compiled = compileHwp(src, () => readFileSync(new URL('../examples/refs/paper.bib', import.meta.url), 'utf8'))
  const preview = new TextDecoder().decode(unzipSync(compiled.bytes)[name])
  assert.match(preview, /살펴보았다 \[1\]/)
  assert.doesNotMatch(preview, /\\cite|\\references/)
})
