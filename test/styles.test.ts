import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileBody, compileText } from '../src/compiler.ts'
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

test('폰팅은 모든 조합에서 텍스트를 유지하고 선택한 목록 양식의 장식만 적용한다', () => {
  const body = [draft.split('\n')]
  for (const citation of styleNames) {
    for (const bibliography of styleNames) {
      const pair = { citation, bibliography }
      const styled = compileBody(body, readBib, pair, { fonting: true })
      const plain = compileBody(body, readBib, pair)
      assert.deepEqual(styled.output, plain.output)
      assert.deepEqual(plain.fontRuns, [])
      const names = styled.fontRuns.filter(run => run.paragraph >= styled.marker.paragraph && run.props.italic)
        .map(({ section, paragraph, start, end }) => Array.from(styled.output[section][paragraph]).slice(start, end).join(''))
      const expected = ['numeric', 'vancouver'].includes(bibliography)
        ? [] : ['Journal of Document Design', '문서연구', '논문 작성과 편집']
      if (bibliography === 'apa') expected.push('3', '8')
      assert.deepEqual(names.sort(), expected.sort(), `${citation} + ${bibliography}`)
      assert.equal(styled.library.get('김2024')?.['container-title'], '문서연구')
    }
  }
})

test('실제 약칭, 학회록, 단행본, 권과 출판 상태를 양식별로 꾸민다', () => {
  const data = `@article{a,author={Lee, A},title={논문 \uE000},journal={a journal of examples},
    shortjournal={J. Appl. Phys.},year={2025},volume=5}
    @article{b,author={Park, B},title={질문},journaltitle={왜?},year={2024}}
    @inproceedings{c,title={발표},booktitle={학술대회},year={2022}}
    @book{d,title={단행본},year={2023}}
    @article{e,title={학술지 미기재},year={2024},pubstate={forthcoming}}`
  const body = [['\\cite{a,b,c,d,e}', '\\references{paper.bib}']]
  const names = (style: Style, inline = false) => {
    const plan = compileBody(body, () => data, style, { fonting: true })
    assert.ok(plan.references.join('').includes('\uE000'))
    return plan.fontRuns.filter(run => (run.paragraph === 0) === inline).map(({ paragraph, start, end, props }) =>
      (props.bold ? '굵게 ' : '') + Array.from(plan.output[0][paragraph]).slice(start, end).join('')).sort()
  }
  assert.deepEqual(names('ieee'), ['J. Appl. Phys.', '왜?', '학술대회', '단행본', '굵게 Forthcoming'].sort())
  assert.deepEqual(names('vancouver'), [])
  assert.deepEqual(names('apa'), ['A Journal of Examples', '왜?', '학술대회', '단행본', '5', '학술지 미기재'].sort())
  assert.deepEqual(names('apa', true), ['단행본', '학술지 미기재'])
})
