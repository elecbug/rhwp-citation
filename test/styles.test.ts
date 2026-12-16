import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileText } from '../src/compiler.ts'
import { styleNames, styles, type Style } from '../src/styles.ts'

const draft = readFileSync(new URL('../examples/paper.txt', import.meta.url), 'utf8')
const bib = readFileSync(new URL('../examples/refs/paper.bib', import.meta.url), 'utf8')
const readBib = () => bib

test('IEEE는 복수 인용, 쪽 범위, 재인용과 학술지 권호를 구별한다', () => {
  const plan = compileText(draft, readBib, 'ieee')
  assert.deepEqual(plan.edits.map(edit => edit.replacement), [
    '[1]', '[2]', '[1], [3]', '[1, pp. 42–43]', '[3]',
  ])
  assert.equal(plan.references[2],
    '[3] M. Lee and J. Park, “Citations in Korean manuscripts,” Journal of Document Design, vol. 3, no. 1, pp. 2–18, 2025.')
})

test('첫 인용이 여러 편이어도 번호형별로 묶고 재인용은 기존 번호를 사용한다', () => {
  const source = '\\cite{김2024b,김2024,lee2025}\n\\cite{lee2025,김2024b}\n\\references{paper.bib}'
  const groups = (style: Style) => compileText(source, readBib, style).edits.map(edit => edit.replacement)
  assert.deepEqual(groups('numeric'), ['[1, 2, 3]', '[1, 3]'])
  assert.deepEqual(groups('ieee'), ['[1], [2], [3]', '[1], [3]'])
  assert.deepEqual(groups('vancouver'), ['(1–3)', '(1,3)'])
})

test('같은 원고의 저자 두 명과 특정 쪽을 양식별로 표시한다', () => {
  const expected: Record<Style, string> = {
    numeric: '[1, 12쪽]',
    ieee: '[1, p. 12]',
    vancouver: '(1, p. 12)',
    apa: '(Lee & Park, 2025, p. 12)',
    chicago: '(Lee and Park 2025, 12)',
    harvard: '(Lee and Park, 2025, p. 12)',
    mla: '(Lee and Park 12)',
  }
  for (const style of styleNames) {
    const plan = compileText('\\cite[12]{lee2025}\n\\references{paper.bib}', readBib, style)
    assert.equal(plan.edits[0].replacement, expected[style], style)
  }
})

test('모든 본문과 목록 조합에서 인용, 정렬, 번호, 동년 구분이 일치한다', () => {
  for (const citation of styleNames) {
    const preset = compileText(draft, readBib, citation)
    for (const bibliography of styleNames) {
      const label = `${citation} + ${bibliography}`
      const { edits, references, unused } = compileText(draft, readBib, { citation, bibliography })
      assert.deepEqual(edits, preset.edits, label)
      if (citation === bibliography) assert.deepEqual(references, preset.references, label)
      assert.deepEqual(unused, ['park2021'], label)
      assert.equal(references.length, 3, label)
      const numbered = styles[citation].kind === 'number' || styles[bibliography].kind === 'number'
      const [article, book, english] = numbered ? references : references.toReversed()
      assert.match(article, /한국어 학술 문서의 인용 방식/, label)
      assert.match(book, /논문 작성과 편집/, label)
      assert.match(english, /Citations in Korean manuscripts/i, label)
      if (numbered) {
        const numbering = styles[bibliography].kind === 'number' ? bibliography : citation
        references.forEach((row, i) => {
          const prefix = numbering === 'vancouver' ? `${i + 1}. ` : `[${i + 1}] `
          assert.ok(row.startsWith(prefix), label)
        })
      } else {
        assert.match(english, /^Lee,/, label)
      }
      if (styles[citation].kind === 'author-date') {
        assert.match(edits[0].replacement, /2024b/, label)
        assert.match(article, /2024b/, label)
        assert.match(edits[1].replacement, /2024a/, label)
        assert.match(book, /2024a/, label)
      }
    }
  }
})

test('혼합 양식은 제목과 DOI의 연도를 건드리지 않고 다시 조판할 때 이전 구분자를 지운다', () => {
  const data = bib.replace('한국어 학술 문서의 인용 방식', '한국어 2024')
    .replace('volume  = {8}', 'volume  = {8}, doi = {10.1234/2024}')
  const mixed = compileText(draft, () => data, { citation: 'apa', bibliography: 'ieee' })
  assert.match(mixed.references[0], /한국어 2024,”.*2024b.*10\.1234\/2024\./)
  const ieee = compileText(draft, () => data, 'ieee')
  assert.doesNotMatch(ieee.references.join(' '), /2024[ab]/)
  assert.match(ieee.references[0], /한국어 2024,”.*2024.*10\.1234\/2024\./)
})
