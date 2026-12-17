import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { complete, format, load, search } from '../desktop/picker.ts'
import { compileText } from '../src/compiler.ts'
import { citeCommand } from '../src/markers.ts'

const bib = readFileSync(new URL('../examples/refs/paper.bib', import.meta.url), 'utf8')
const command = (query: string) => format(search(query), 'keys', '')

test('한글의 문단 스캔이 닫는 괄호까지 반환해도 커서를 인용 밖으로 오인하지 않는다', t => {
  const compiler = process.platform === 'win32' ? 'g++' : 'c++'
  const { error } = spawnSync(compiler, ['--version'])
  if (error && 'code' in error && error.code === 'ENOENT') {
    t.skip('로컬 C++ 컴파일러가 없습니다.')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'rhwp-caret-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const binary = join(dir, process.platform === 'win32' ? 'paragraph.exe' : 'paragraph')
  const source = fileURLToPath(new URL('desktop-paragraph.cpp', import.meta.url))
  execFileSync(compiler, ['-std=c++17', '-finput-charset=UTF-8', source, '-o', binary])
  execFileSync(binary)
})

test('본문 자동완성은 커서 앞의 키로만 검색하고 빈 괄호에서는 모든 키를 보여 준다', () => {
  load(`@misc{zlee,title={Lee}}
    @misc{lee2025,title={Gamma}}
    @misc{lee,title={Beta}}
    @misc{Lee2023,title={Lee}}
    @misc{lee2024,title={Alpha}}`)
  const keys = (left: string, right = '}') => format(complete(left, right).matches, 'keys', '')
  assert.equal(keys('내용 \\cite{'), 'Lee2023,lee,lee2024,lee2025,zlee')
  assert.equal(keys('내용 \\cite{lee'), 'lee,lee2024,lee2025')
  assert.equal(keys('₩cite[4-5]{Lee'), 'Lee2023')
  assert.equal(keys('￦cite{lee202', '} 이후 \\cite{zlee}'), 'lee2024,lee2025')
  const miss = complete('\\cite{없는키', '}')
  assert.equal(miss.inside, true)
  assert.deepEqual(miss.matches, [])
  for (const left of ['본문', '\\cite{lee}', '\\references{', '\\\\cite{', '\\cite{abc\n', '\\cite']) {
    assert.equal(complete(left, '}').inside, false)
  }
  assert.throws(() => complete('\\cite{lee', ''), /닫는 중괄호/)
})

test('여러 문헌 중 커서가 놓인 키만 대체하고 다른 키와 공백을 보존한다', () => {
  load(bib)
  const left = '앞 \\cite{park2021,  le'
  const right = 'eOLD , 김2024} 뒤'
  const c = complete(left, right)
  assert.equal(c.prefix, 'le')
  assert.equal(c.suffix, 'eOLD')
  const inserted = format(c.matches, 'keys', '')
  assert.equal(left.slice(0, -c.prefix.length) + inserted + right.slice(c.suffix.length),
    '앞 \\cite{park2021,  lee2025 , 김2024} 뒤')
  assert.equal(format(complete('\\cite{park2021, ', ',김2024}').matches, 'keys', ''), 'lee2025,김2024b')
  const decomposed = '김'.normalize('NFD')
  const korean = complete('\\cite{' + decomposed, '}')
  assert.equal(korean.prefix, decomposed)
  assert.equal(format(korean.matches, 'keys', ''), '김2024,김2024b')
})

test('이미 중첩된 인용 안에서 명령을 더 넣지 않고 정상 인용의 닫는 괄호 안팎을 구분한다', () => {
  load(bib)
  assert.throws(() => complete('\\cite{\\cite{', '}}'), /겹쳐/)
  assert.throws(() => complete('\\cite{lee\\cite{}', '}'), /겹쳐/)
  assert.throws(() => complete('₩cite[5]{￦cite{lee}', '}'), /겹쳐/)
  const left = '앞 \\cite{김2024} 뒤 \\cite{lee'
  assert.equal(format(complete(left, '}').matches, 'keys', ''), 'lee2025')
  assert.equal(complete(left + '}', '').inside, false)
  assert.equal(complete('\\cite{\\cite{}} 뒤 \\cite{', '}').inside, true)
})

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
