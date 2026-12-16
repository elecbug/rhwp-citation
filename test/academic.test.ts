import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bibtexWarnings, classicBibtex, readBbl } from '../src/bibtex-cli.ts'
import { parseBib } from '../src/bibtex.ts'
import { compileText } from '../src/compiler.ts'
import { styleNames, type Style } from '../src/styles.ts'

const draft = readFileSync(new URL('../examples/academic.txt', import.meta.url), 'utf8')
const bib = readFileSync(new URL('../examples/refs/academic.bib', import.meta.url), 'utf8')
const readBib = () => bib

test('고전 BibTeX가 책 제목을 빠뜨릴 수 있는 인용 문헌만 알려 준다', () => {
  const data = parseBib(`@inbook{first,title={A chapter},booktitle={The collection},year=2022}
    @inbook{second,title={A book},chapter=1,year=2024}
    @incollection{third,title={Another chapter},booktitle={The collection},year=2022}
    @inbook{unused,title={One chapter},booktitle={Book},year=2024}`)
  const problems = bibtexWarnings(['first', 'second', 'third'], data)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /first.*@inbook.*@incollection/)
})

test('IEEEtran과 Vancouver의 .bbl에서 글자 서식과 본문을 남긴다', () => {
  assert.equal(typeof classicBibtex('ieeetran'), 'function')
  assert.equal(typeof classicBibtex('Vancouver'), 'function')
  const raw = String.raw`\begin{thebibliography}{2}
\providecommand{\bibinfo}[2]{#2}
\bibitem{a}
\BIBentryALTinterwordspacing
J.~Lee, \BIBforeignlanguage{english}{\emph{A Book}}.\hskip 1em plus
  0.5em minus 0.4em\relax Seoul, 2023.
\BIBentrySTDinterwordspacing
\bibitem{b}
\newblock \bibinfo{title}{Notes on \textbf{type}}.
\end{thebibliography}`
  const entries = readBbl(raw, ['a','b'], 'rhwp')
  assert.equal(entries.get('a')!.text, '[1] J.\u00a0Lee, A Book. Seoul, 2023.')
  assert.equal(entries.get('a')!.runs[0].props.italic, true)
  assert.equal(entries.get('b')!.text, '[2] Notes on type.')
  assert.equal(entries.get('b')!.runs[0].props.bold, true)
})

test('스마트 문장부호가 적용된 총서를 중복하지 않고 URL에 포함된 논문 번호를 보완한다', () => {
  const data = `@inproceedings{a,author={Park, Min},title={A paper},series={Symposium '23},
    booktitle={Conference on Typesetting},year=2023}
    @article{b,author={River, Alex},title={A study},journal={Test},year=2024,
      article-number={193},volume=4,number=6,url={https://example.org/4/6/193}}
    @article{c,author={Lee, Jun},title={A result},journal={Study},year=2020,
      articleno={A18},doi={10.5555/A18}}
    @article{d,author={Kim, Soo},title={More data},journal={Sample},year=2022,
      eid={T12},note={Art. no. T12}}`
  for (const style of styleNames) {
    const plan = compileText('\\cite{a,b,c,d}\n\\references{x.bib}', () => data, style, { fonting: true })
    const result = plan.references.join('\n')
    assert.equal(result.match(/Symposium [’']23/giu)?.length, 1, style)
    for (const id of ['193', 'A18', 'T12']) assert.equal(result.split(`Art. no. ${id}`).length, 2, style)
    const strict = compileText('\\cite{b}\n\\references{x.bib}', () => data, style, { strictCsl: true })
    assert.doesNotMatch(strict.references[0], /Art\. no\. 193/)
  }
})

test('and others는 생략 저자로 처리하고 이름이나 단체명에 들어간 others는 그대로 둔다', () => {
  const data = `@article{a,author={Lee, Min and others},title={A study},journal={Demo},year=2025}
    @book{b,editor={Doe, John and Tan, Ada and others},title={Collected essays},year=2026}
    @book{c,author={{Authors and others}},title={Other writing},year=2024}
    @book{d,author={Brown, Taylor and {others}},title={Names},year=2023}`
  for (const name of styleNames) {
    for (const fonting of [true, false]) {
      const p = compileText('\\cite{a} \\cite{b} \\cite{c} \\cite{d}\n\\references{x.bib}', () => data, name, { fonting })
      const refs = new Map(p.referenceKeys.map((key, i) => [key, p.references[i]]))
      for (const key of ['a', 'b']) {
        assert.match(refs.get(key)!, /et al\./iu)
        assert.doesNotMatch(refs.get(key)!, /\bothers\b/iu)
      }
      assert.match(refs.get('c')!, /Authors and others/iu)
      assert.match(refs.get('d')!, /\bothers\b/iu)
      if (['chicago', 'apa', 'harvard', 'mla'].includes(name)) {
        assert.match(p.edits[0].replacement, /Lee et al\./u)
      }
    }
  }
})

test('APA의 마지막 저자와 줄임표는 전체 명단을 알려 준 긴 문헌에만 남긴다', () => {
  const people = Array.from({ length: 21 }, (_, i) => `Member${i + 1}, Alex`).join(' and ')
  const data = `@book{full,author={${people}},title={Full},year=2025}
    @book{partial,author={Park, Jun and others},title={Partial},year=2025}`
  const p = compileText('\\cite{partial,full}\n\\references{x.bib}', () => data, 'apa')
  assert.match(p.references[p.referenceKeys.indexOf('partial')], /Park, J\., et al\./)
  const full = p.references[p.referenceKeys.indexOf('full')]
  assert.match(full, /Member19.*….*Member21/)
  assert.doesNotMatch(full, /Member20/)
  const next = compileText('\\cite{full}\n\\references{x.bib}', () => data, 'apa')
  assert.equal(next.references[0], full)
})

test('DOI나 웹 주소 속 ISBN·ISSN과 독립적인 출판 식별자를 구별한다', () => {
  const data = `@incollection{a,title={A chapter},booktitle={Library},
    isbn={978-3-16-148410-0},doi={10.5555/978-3-16-148410-0_3},year=2025}
    @article{b,title={A paper},journal={Test},year=2026,
      issn={0123-4567},doi={10.5555/0123-4567(20)01}}
    @book{c,title={A book},year=2026,isbn={0130000000},
      url={https://example.org/0130000000},note={ISBN 0130000000}}`
  for (const style of styleNames) {
    const p = compileText('\\cite{b,c,a}\n\\references{r.bib}', () => data, style, { fonting: true })
    const byKey = new Map(p.referenceKeys.map((key, i) => [key, p.references[i]]))
    assert.match(byKey.get('a')!, /ISBN 978-3-16-148410-0/)
    assert.match(byKey.get('b')!, /ISSN 0123-4567/)
    assert.equal(byKey.get('c')!.split('ISBN 0130000000').length, 2)
    assert.equal(byKey.get('a')!.split('10.5555/978-3-16-148410-0_3').length, 2)
  }
})

test('보고서·학위논문의 기본 장르를 읽을 수 있는 이름으로 출력하고 명시한 type을 유지한다', () => {
  const data = `@techreport{r,title={Report},institution={Office},year=2020}
    @phdthesis{p,title={Research},school={University},year=2021}
    @mastersthesis{m,title={Text},school={University},year=2023}
    @techreport{w,title={Custom},institution={Office},year=2024,type={Working paper}}`
  const p = compileText('\\cite{r,p,m,w}\n\\references{r.bib}', () => data, 'ieee')
  assert.match(p.references[0], /Technical report/)
  assert.match(p.references[1], /PhD dissertation/)
  assert.match(p.references[2], /Master[’']s thesis/)
  assert.match(p.references[3], /Working paper/)
  assert.doesNotMatch(p.references.join(' '), /techreport|phdthesis|mathesis/i)
})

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

test('실제로 목록에 들어간 부모 문헌의 번호를 자식 항목 안의 교차 인용에도 적용한다', () => {
  const crossref = bbl.replace('Sample.', 'In Lee~\\cite{c}.')
  const keys = ['가', 'c', 'b']
  const child = readBbl(crossref, keys, 'rhwp').get('가')
  assert.match(child!.text, /^\[3\] In Lee\s\[2\]\./u)
  assert.throws(() => readBbl(crossref.replace('\\cite{c}', '\\cite{missing}'), keys, 'text'), /교차 인용/)
})
