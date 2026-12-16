import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { format, load, search } from '../desktop/picker.ts'
import { compileText } from '../src/compiler.ts'
import { citeCommand } from '../src/markers.ts'

const bib = readFileSync(new URL('../examples/refs/paper.bib', import.meta.url), 'utf8')
const command = (query: string) => format(search(query), 'keys', '')

test('한글 경로, 키와 쪽 범위가 도우미에서 CLI까지 보존된다', () => {
  const rows = load('\uFEFF' + bib)
  assert.equal(rows.length, 4)
  assert.equal(rows[1].key, '김2024')
  assert.equal(command('2024 문서연구 김연구'), '김2024')
  assert.equal(command('ＫＯＲＥＡＮ park'), 'lee2025')
  assert.equal(command('김2024'.normalize('NFD')), '김2024,김2024b')
  assert.equal(command('2024'), '김2024,김2024b')
  const citation = format([1], 'cite', '42 -- 43')
  const multiple = format([3, 2, 0], 'cite', '')
  const marker = format([], 'references', '문헌\\논문 서지.bib')
  assert.equal(citation, '\\cite[42-43]{김2024}')
  assert.equal(multiple, '\\cite{park2021,김2024b,lee2025}')
  assert.equal(marker, '\\references{문헌/논문 서지.bib}')
  const plan = compileText([citation, multiple, marker].join('\n'), path => {
    assert.equal(path, '문헌/논문 서지.bib')
    return bib
  }, 'ieee', { compressCitations: true })
  assert.deepEqual(plan.referenceKeys, ['김2024', 'park2021', '김2024b', 'lee2025'])
  assert.deepEqual(plan.output[0].slice(0, 2), ['[1, pp. 42–43]', '[2]–[4]'])
})

test('검색은 제목보다 정확한 키와 접두사를 우선하며 서지와 DOI를 찾는다', () => {
  const data = String.raw`@string{event = "Proceedings of Test"}
    @inproceedings{child,author={José García},title={A \emph{demo}},crossref={base}}
    @proceedings{base,title=event,booktitle=event,year={2026}}
    @article{demo2,title={Other},doi={https://doi.org/10.5555/One}}
    @misc{demo,note={Test material},annote={private}}`
  const rows = load(data)
  assert.equal(rows[0].title, 'A demo')
  assert.match(rows[0].details, /José García.*2026.*Proceedings of Test/u)
  assert.equal(rows[3].title, 'Test material')
  assert.equal(command('demo'), 'demo,demo2,child')
  assert.equal(command('test García'), 'child')
  assert.equal(command('jose garcia'), 'child')
  assert.equal(command('10.5555/one'), 'demo2')
  assert.deepEqual(search('private'), [])
  assert.deepEqual(search(''), [0, 1, 2, 3])
  load('@misc{Test,title={One}} @misc{test,title={Two}}')
  assert.equal(command('test'), 'test,Test')
  assert.equal(command('Test'), 'Test,test')
  const [row] = load('@misc{item,author={Park, Jun and others},title={Notes}}')
  assert.equal(row.details, 'Jun Park 외')
  assert.deepEqual(search('others'), [])
})

test('서지 교체 실패 이후 이전 키를 반환하지 않는다', () => {
  load(bib)
  assert.throws(() => load(bib + bib), /중복/)
  assert.deepEqual(search(''), [])
  assert.throws(() => format([0], 'cite', ''), /다시 선택/)
  assert.throws(() => load(''), /문헌이 없습니다/)
})

test('빈 선택, 중복, 잘못된 쪽 번호와 원고 밖의 상대 경로를 거절한다', () => {
  load(bib)
  for (const ids of [[], [-1], [1.5], [0, 0], [4]]) {
    assert.throws(() => format(ids, 'keys', ''), /다시 선택/)
  }
  assert.throws(() => format([0, 1], 'cite', '15'), /쪽 번호/)
  assert.throws(() => format([1], 'cite', '5]{other}'), /쪽 번호/)
  assert.throws(() => format([1], 'unsupported', ''), /삽입 형식/)
  for (const path of ['C:\\file.bib', '\\\\host\\dir\\a.bib', 'https://example.org/a.bib',
    'a/../b.bib', 'a₩..₩b.bib', 'a}.bib', '\n', 'hello.txt', '/tmp/b.bib', 'a\nb.bib']) {
    assert.throws(() => format([], 'references', path), /상대 경로/)
  }
  assert.throws(() => citeCommand(['가', '가'.normalize('NFD')]), /두 번/)
  assert.throws(() => citeCommand(['a}']), /문헌 키/)
  assert.throws(() => citeCommand(['a\0b']), /문헌 키/)
  assert.throws(() => citeCommand([]), /문헌 키/)
})
