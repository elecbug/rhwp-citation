import test from 'node:test'
import assert from 'node:assert/strict'
import { compileBody, compileText, outputName, utf8 } from '../src/compiler.ts'
import { parseBib } from '../src/bibliography.ts'
import { scan } from '../src/markers.ts'

const bib = String.raw`
@string{lab = "가상출판사"}
@book{b, title={{HWP} Research}, author="Lee, Min", publisher=lab, year=2025}
@book{김, title={두 번째 연구}, author={김연구}, year={2024}}
@book{김2, title={첫 번째 연구}, author={김연구}, year={2024}}
@book{a, title={Only in library}}`
const marker = '\\references{서지 자료/paper.bib}'
const read = () => bib

test('한글 경로를 한 번만 읽고 전 구역에서 최초 등장한 순서대로 인용한다', () => {
  const paths: string[] = []
  const body = [['🔎 \\cite{김}와 \\cite{b, 김}.', marker], ['부록 \\cite[42--43]{김2}와 \\cite{김}']]
  const result = compileBody(body, path => { paths.push(path); return bib }, 'numeric')
  assert.deepEqual(paths, ['서지 자료/paper.bib'])
  assert.equal(result.edits[0].offset, 2)
  assert.equal(result.output[0][0], '🔎 [1]와 [1, 2].')
  assert.equal(result.output[1][0], '부록 [3, 42–43쪽]와 [1]')
  assert.match(result.output[0][1], /^\[1\] 김연구. 두 번째 연구/)
  assert.match(result.output[0][2], /^\[2\] Lee M\. HWP Research\. 가상출판사/)
  assert.match(result.output[0][3], /^\[3\] 김연구. 첫 번째 연구/)
  assert.deepEqual(result.unused, ['a'])
  assert.equal(body[0][1], marker)
})

test('APA는 동일 저자의 같은 해 논문을 앞선 인용까지 구분한다', () => {
  const { output: [paragraphs] } = compileText(`\\cite{김}\n\\cite[42]{김2}\n${marker}`, read, 'apa')
  const a = paragraphs[0].match(/^\(김연구, 2024([ab])\)$/)
  const b = paragraphs[1].match(/^\(김연구, 2024([ab]), p\. 42\)$/)
  assert.ok(a && b)
  assert.notEqual(a[1], b[1])
  assert.ok(paragraphs.find(text => text.includes(`(2024${a[1]}). 두 번째 연구`)))
  assert.ok(paragraphs.find(text => text.includes(`(2024${b[1]}). 첫 번째 연구`)))
})

test('같은 프로세스에서 서지를 수정하고 다시 컴파일해도 이전 문헌이 남지 않는다', () => {
  const source = `\\cite{김}\n${marker}`
  for (const style of ['apa', 'numeric'] as const) {
    const first = compileText(source, read, style)
    const next = compileText(source, () => bib.replaceAll('김연구', '이수정'), style)
    assert.match(first.references[0], /김연구/)
    assert.match(next.references[0], /이수정/)
    assert.doesNotMatch(next.output[0].join(' '), /김연구/)
  }
})

test('문헌 키의 대소문자, 정규화, 제어문자와 일반 문자열을 구분한다', () => {
  const source = `\\\\cite{김} \\citet{b} \\cite{${'김'.normalize('NFD')}}\\cite{b}\r\n${marker}\r\n`
  const result = compileText(source, read)
  assert.equal(result.output[0][0], '\\\\cite{김} \\citet{b} [1][2]')
  assert.match(utf8(result.bytes, '중간본'), /\r\n$/)
  assert.throws(() => compileText(`\\cite{B}\n${marker}`, read), /1구역 1문단.*없는 키.*B/)
  assert.equal(scan([['\\references{C:\\cite\\references\\paper.bib}', '\\cite{a}']]).marker.path,
    'C:\\cite\\references\\paper.bib')
  assert.equal(outputName('paper.v2.HWPX'), 'paper.v2.compiled.HWPX')
})

test('키 우선, 정확한 전체 제목, 동명 문헌 거부, 중복 인용 방지', () => {
  const input = `\\cite{두 번째 연구} \\cite{김} \\cite[5]{HWP Research}\n${marker}`
  const result = compileText(input, read)
  assert.equal(result.output[0][0], '[1] [1] [2, 5쪽]')
  assert.equal(result.references.length, 2)
  assert.throws(() => compileText(input, () => bib + '@misc{other,title={두 번째 연구}}'), /같은 제목.*김, other/)
  assert.throws(() => compileText(`\\cite{김,두 번째 연구}\n${marker}`, read), /같은 문헌/)
  assert.throws(() => compileText(`\\cite{번째 연구}\n${marker}`, read), /없는 키 또는 제목/)
  const same = compileText(`\\cite{김}\n${marker}`, () => bib + '@misc{other,title={김}}')
  assert.match(same.references[0], /두 번째 연구/)
})

test('잘못된 문법과 모호한 표지는 파일을 읽기 전에 거부한다', () => {
  const invalid: [string, RegExp][] = [
    ['\\cite{b}', /references/],
    ['이미 조판된 [1]', /cite/],
    [`\\cite{b}\n${marker}\n${marker}`, /두 개/],
    [`\\cite{b}\n목록 ${marker}`, /단독/],
    ['\\cite{b}\n\\references{x.txt}', /단독/],
    [`\\cite{b,}\n${marker}`, /빈 키/],
    [`\\cite{b,b}\n${marker}`, /중복/],
    [`\\cite{b\n${marker}`, /문법/],
    [`\\cite[32]{김,b}\n${marker}`, /쪽 번호/],
    [`\\cite[]{김}\n${marker}`, /쪽 번호/],
  ]
  for (const [input, pattern] of invalid) {
    assert.throws(() => compileText(input, () => assert.fail('unexpected read')), pattern)
  }
})

test('깨진 BibTeX, 빈 서지, 중복과 미해결 키는 오류다', () => {
  assert.throws(() => parseBib('@book{x,title={a}'), /구문 오류/)
  assert.throws(() => parseBib('% comment'), /문헌이 없습니다/)
  assert.throws(() => parseBib(bib + '@article{김, title="중복"}'), /중복.*김/)
  assert.throws(() => compileText(`\\cite{bad}\n\\cite{missing}\n${marker}`, read),
    /1문단.*bad\n.*2문단.*missing/)
  assert.throws(() => utf8(Uint8Array.of(0xff), 'paper.bib'), /UTF-8/)
})
