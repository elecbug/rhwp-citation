import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readBbl } from '../src/bibtex-cli.ts'
import { compileText } from '../src/compiler.ts'
import { styleNames, type Style } from '../src/styles.ts'

const draft = readFileSync(new URL('../examples/academic.txt', import.meta.url), 'utf8')
const bib = readFileSync(new URL('../examples/refs/academic.bib', import.meta.url), 'utf8')
const readBib = () => bib

test('한 인용만 정렬·압축하고 두 편, 쪽 인용, 떨어진 인용과 목록 번호를 보존한다', () => {
  const keys = Array.from({ length: 12 }, (_, i) => 'k' + (i + 1))
  const database = keys.map(key => `@book{${key},title={Work ${key}}}`).join('\n')
  const text = String.raw`\cite{${keys.join(',')}}
\cite{k12,k2,k3,k7,k6,k1,k5,k11,k10} \cite{k9,k8}
\cite[42--43]{k10}
\cite{k1}\cite{k2}\cite{k3}
\references{refs.bib}`
  const compile = (citation: Style, compressCitations?: boolean) =>
    compileText(text, () => database, { citation, bibliography: 'apa' }, { compressCitations })
  const compact = compile('numeric', true)
  assert.deepEqual(compact.output[0].slice(0, 4), [
    '[1–12]', '[1–3, 5–7, 10–12] [8, 9]', '[10, 42–43쪽]', '[1][2][3]',
  ])
  assert.deepEqual(compact.references, compile('numeric', false).references)
  assert.match(compact.references[9], /^\[10\] Work k10/)
  assert.equal(compile('ieee', true).output[0][1], '[1]–[3], [5]–[7], [10]–[12] [8], [9]')
  assert.equal(compile('ieee', true).output[0][2], '[10, pp. 42–43]')
  assert.equal(compile('vancouver', true).output[0][1], '(1–3,5–7,10–12) (8,9)')
  assert.equal(compile('vancouver').output[0][0], '(1–12)')
  assert.equal(compile('vancouver', false).output[0][0], '(1,2,3,4,5,6,7,8,9,10,11,12)')
  assert.deepEqual(compile('apa', true).output, compile('apa').output)
})

test('예제는 본문과 목록의 문자, 번호와 note 위치를 서식과 무관하게 유지한다', () => {
  for (const style of styleNames) {
    const styled = compileText(draft, readBib, style, { fonting: true, compressCitations: true })
    assert.deepEqual(styled.bytes, compileText(draft, readBib, style, { compressCitations: true }).bytes)
    assert.ok(styled.references.find(ref => /Shared bibliographies/i.test(ref))?.includes('Best paper award'))
    assert.ok(styled.references.find(ref => /language of references/i.test(ref))?.includes('Working paper. Version 2.'))
    const online = styled.references.find(ref => /citation dataset/i.test(ref))!
    assert.equal(online.split('https://example.org/data').length, 2, style)
    assert.match(online, /Data release 1\.2/)
    const runs = styled.fontRuns.map(({ paragraph, start, end }) =>
      Array.from(styled.output[0][paragraph]).slice(start, end).join(''))
    assert.ok(runs.includes('replication guide'), style)
    if (style === 'ieee') assert.deepEqual(runs, [
      'Journal of Document Design', 'replication guide', 'Proceedings of the Symposium on Document Design',
      'A Guide to Scholarly Editing', 'Editing Research Papers',
    ])
  }
  const strict = compileText(draft, readBib, 'ieee', { strictCsl: true, fonting: true })
  assert.doesNotMatch(strict.references.join('\n'), /replication guide|Best paper award|Version 2/)
})

test('공개 서지와 식별자는 한 번만 출력하고 개인 메모와 첨부 경로는 제외한다', () => {
  const data = String.raw`@misc{a,
    title={The main topic},author={Doe, Jane}, year=2025, note={AI},
    addendum={\protect\LaTeX{} \& \BibTeX{} \emph{guide}},
    howpublished={\url{https://example.org/a_b?x=1&y=2}},url={https://example.org/a_b?x=1&y=2},
    urldate={2026-02-02}, doi={https://doi.org/10.1234/test},
    eprint={2501.12345},archivePrefix={arXiv},primaryClass={cs.CL},
    isbn={978-3-16-148410-0},issn={1234-5678},version={3.1},
    abstract={private abstract},annote={private note},keywords={private words},file={/private/draft}}
    @misc{b,title={Duplicate links},doi={doi:10.4321/abc},url={https://doi.org/10.4321/abc}}
    @misc{c,title={Preview},note={arXiv:1903.01234},archiveprefix={arXiv},eprint={1903.01234},
      primaryclass={cs.AI},url={https://arxiv.org/abs/1903.01234}}`
  for (const style of styleNames) {
    const plan = compileText('\\cite{a,b,c}\n\\references{a.bib}', () => data, style, { fonting: true })
    const combined = plan.references.join('\n')
    for (const field of ['AI.', 'LaTeX & BibTeX guide', 'https://example.org/a_b?x=1&y=2', '2026',
      'arXiv:2501.12345 [cs.CL]', '978-3-16-148410-0', '1234-5678', '10.1234/test', '10.4321/abc',
      '1903.01234', '[cs.AI]', '3.1']) {
      assert.equal(combined.split(field).length, 2, `${style} ${field}\n${combined}`)
    }
    assert.doesNotMatch(combined, /private|doi\.org\/https|\\protect|<i>|<\/i>/)
  }
})

test('note만 있는 문헌과 학회록의 crossref, @string, 공개 기관을 보완한다', () => {
  const data = String.raw`@string{conference="Test Conference"}
    @inproceedings{child, crossref={parent}, title={Short}, author={Lee, Hana},note={Won a prize}}
    @proceedings{parent, year={2024}, organization={Example Society},
      title="Proceedings of " # conference, publisher={Example Press}}
    @misc{memo,note={참고 자료}}`
  for (const style of styleNames) {
    const plan = compileText('\\cite{child,memo}\n\\references{refs.bib}', () => data, style)
    assert.deepEqual(plan.unused, ['parent'])
    assert.equal(plan.references.length, 2)
    const child = plan.references.find(ref => ref.includes('Won a prize'))!
    assert.match(child, /Proceedings of Test Conference/i)
    assert.equal(child.split('Example Society').length, 2)
    assert.match(child, /2024/)
    assert.equal(plan.references.join('\n').split('참고 자료').length, 2)
  }
})

test('장과 쪽이 있는 고전 inbook, URL만 있는 자료와 소프트웨어 버전을 처리한다', () => {
  const data = String.raw`@inbook{a,author={Lee, Jun},title={A Guide},publisher={Press},year=2026,
      chapter=3,pages={24--29},series={Systems}}
    @misc{b,howpublished={\url{https://example.org/RpCase}}}
    @software{c,title={Code},version={2.0},year=2026}`
  for (const style of styleNames) {
    const plan = compileText('\\cite{a,b,c}\n\\references{x.bib}', () => data, style, { fonting: true })
    const lines = plan.references.join('\n')
    assert.equal(lines.split(/(?:chapter|ch\.) 3/iu).length, 2, lines)
    assert.equal(lines.split('24–29').length, 2, lines)
    assert.equal(lines.split('Systems').length, 2, lines)
    assert.equal(lines.split('https://example.org/RpCase').length, 2, lines)
    assert.equal(lines.split('2.0').length, 2, lines)
    assert.doesNotMatch(lines, /<span|[.,] , /)
  }
})

test('제목 인용은 TeX 서식을 제외한 실제 표시 제목을 찾는다', () => {
  const data = String.raw`@article{a,title={Notes on \emph{typography}},journal={Design},year=2025}`
  const plan = compileText('\\cite{Notes on typography}\n\\references{x.bib}', () => data, 'ieee', { fonting: true })
  assert.deepEqual(plan.edits[0].keys, ['a'])
  assert.match(plan.references[0], /Notes on typography/)
})

const bbl = String.raw`\begin{thebibliography}{3}

\bibitem{b}
Jane Doe.
\newblock {\em A book}.
\newblock 2023.

\bibitem{c}
C.~Lee.
\newblock A \textbf{report}.

\bibitem{가}
Sample.
\newblock \LaTeX{} guide, pp. 23--24.

\end{thebibliography}`

test('BibTeX 목록에서 매긴 번호를 본문, 쪽과 범위 인용에 다시 연결한다', () => {
  const source = String.raw`\cite{가} \cite{b} \cite{가,b,c} \cite[12]{c}
\references{refs.bib}`
  const data = '@book{가,title={A}} @book{b,title={B}} @book{c,title={C}}'
  const plan = compileText(source, () => data, 'ieee', {
    fonting: true, compressCitations: true,
    bibtex(raw, keys, mode) {
      assert.equal(raw, data)
      assert.deepEqual(keys, ['가', 'b', 'c'])
      return readBbl(bbl, keys, mode)
    },
  })
  assert.equal(plan.output[0][0], '[3] [1] [1]–[3] [2, p. 12]')
  assert.deepEqual(plan.references, [
    '[1] Jane Doe. A book. 2023.', '[2] C.\u00a0Lee. A report.', '[3] Sample. LaTeX guide, pp. 23–24.',
  ])
  assert.deepEqual(plan.fontRuns.map(({ paragraph, start, end, props }) =>
    [plan.output[0][paragraph].slice(start, end), props]), [['A book', { italic: true }], ['report', { bold: true }]])
})

test('BibTeX 결과에 문헌이 누락되거나 중복되면 출력을 중단한다', () => {
  const keys = ['가', 'b', 'c']
  assert.throws(() => readBbl('', keys, 'text'), /thebibliography/)
  assert.throws(() => readBbl(bbl, [...keys, 'extra'], 'text'), /일치하지 않/)
  assert.throws(() => readBbl(bbl.replace('{c}', '{b}'), keys, 'text'), /일치하지 않/)
  assert.equal(readBbl(bbl.replace('가', '가'.normalize('NFD')), keys, 'text').get('가')?.text,
    '[3] Sample. LaTeX guide, pp. 23–24.')
})
