import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fileReader } from '../src/node.ts'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const bib = '@book{work, title={Example}, author={Kim, Mina}, year=2024}'
const draft = '원고 \\cite{work}.\n참고문헌\n\\references{refs/내 서지.bib}\n부록'

function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'rhwp-citation-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manuscript = join(dir, '원고', 'paper.txt')
  const bibliography = join(dir, '원고', 'refs', '내 서지.bib')
  const output = join(dir, '원고', 'paper.compiled.txt')
  mkdirSync(join(dir, '원고', 'refs'), { recursive: true })
  writeFileSync(manuscript, draft)
  writeFileSync(bibliography, bib)
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, manuscript, ...args], {
    encoding: 'utf8', cwd: dir,
  })
  return { dir, manuscript, bibliography, output, run }
}

test('실행 폴더와 다른 초고 폴더에서 .bib을 찾아 변경된 문헌을 반영한다', t => {
  const { run, output, bibliography, manuscript } = fixture(t)
  assert.equal(run('--check').status, 0)
  assert.equal(existsSync(output), false)
  assert.match(run('--stdout', '--style', 'apa').stdout, /원고 \(Kim, 2024\)/)
  assert.equal(existsSync(output), false)
  assert.equal(run().status, 0)
  assert.equal(readFileSync(output, 'utf8'), '원고 [1].\n참고문헌\n[1] Kim M. Example. 2024.\n부록')
  writeFileSync(bibliography, bib.replace('Example', 'Revised'))
  assert.notEqual(run().status, 0)
  assert.equal(run('-f').status, 0)
  assert.match(readFileSync(output, 'utf8'), /Revised/)
  assert.notEqual(run('-f', '-o', manuscript).status, 0)
  assert.equal(readFileSync(manuscript, 'utf8'), draft)
})

test('원고 없이 지원 양식을 조회하고 각 옵션은 공통 양식보다 우선한다', t => {
  const list = spawnSync(process.execPath, [cli, '--list-styles'], { encoding: 'utf8' })
  assert.equal(list.status, 0)
  for (const name of ['numeric', 'ieee', 'vancouver', 'apa', 'chicago', 'harvard', 'mla']) {
    assert.match(list.stdout, new RegExp(`^${name}\\s`, 'm'))
  }
  const { run, output } = fixture(t)
  const mixed = run('--citation-style', 'APA', '--style', 'ieee', '--stdout')
  assert.equal(mixed.status, 0, mixed.stderr)
  assert.match(mixed.stdout, /^원고 \(Kim, 2024\)\.\n참고문헌\n\[1\] M\. Kim, Example\./)
  const reversed = run('-s', 'IEEE', '--bibliography-style', 'apa', '--stdout')
  assert.equal(reversed.status, 0, reversed.stderr)
  assert.match(reversed.stdout, /^원고 \[1\]\.\n참고문헌\n\[1\] Kim, M\. \(2024\)\. Example\./)
  assert.equal(existsSync(output), false)
})

test('--fonting은 한글 파일의 적용 구간을 알리고 표준 출력에는 평문만 남긴다', t => {
  const input = fileURLToPath(new URL('../examples/paper.hwp', import.meta.url))
  const check = spawnSync(process.execPath, [cli, input, '--style', 'ieee', '--fonting', '--check'],
    { encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
  assert.match(check.stdout, /양식 글자 서식 3구간 적용/)
  const { run, bibliography } = fixture(t)
  writeFileSync(bibliography, '@article{work,title={논문},journal={문서연구},year=2024}')
  const plain = run('--stdout')
  const styled = run('--stdout', '--fonting')
  assert.equal(styled.status, 0)
  assert.match(styled.stderr, /일반 텍스트/)
  assert.match(styled.stdout, /문서연구/)
  assert.equal(styled.stdout, plain.stdout)
})

test('CLI에서 서지 필드 보완 여부와 연속 번호 압축을 각각 고른다', t => {
  const { run, manuscript, bibliography } = fixture(t)
  writeFileSync(manuscript, draft.replace('{work}', '{a,b,c}'))
  writeFileSync(bibliography, '@book{a,title={A},note={추가 정보}} @book{b,title={B}} @book{c,title={C}}')
  const compact = run('--stdout', '--style', 'ieee', '--compress-citations')
  assert.equal(compact.status, 0, compact.stderr)
  assert.match(compact.stdout, /원고 \[1\]–\[3\]/)
  assert.match(compact.stdout, /추가 정보/)
  const expanded = run('--stdout', '--style', 'vancouver', '--no-compress-citations', '--strict-csl')
  assert.equal(expanded.status, 0, expanded.stderr)
  assert.match(expanded.stdout, /원고 \(1,2,3\)/)
  assert.doesNotMatch(expanded.stdout, /추가 정보/)
  assert.notEqual(run('--compress-citations', '--no-compress-citations').status, 0)
})

test('--bst는 로컬 기본 양식만 허용하고 양식 충돌을 먼저 알린다', t => {
  const { run, output } = fixture(t)
  assert.match(run('--bst', '../custom.bst').stderr, /plain, unsrt, abbrv, ieeetr/)
  assert.match(run('--bst', 'unsrt', '--citation-style', 'mla').stderr, /번호형 본문/)
  for (const args of [['--strict-csl'], ['--bibliography-style', 'apa']]) {
    assert.match(run('--bst', 'ieeetr', ...args).stderr, /동시에 사용할 수 없습니다/)
  }
  assert.equal(existsSync(output), false)
})

test('지원하지 않는 본문이나 목록 양식은 출력 파일을 만들지 않는다', t => {
  const { run, output } = fixture(t)
  for (const flag of ['--style', '--citation-style', '--bibliography-style']) {
    const result = run(flag, 'constructor')
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /지원하지 않는 양식.*constructor.*ieee/)
    assert.equal(existsSync(output), false)
  }
})

test('오류가 있는 초고는 기존 중간본과 서지를 훼손하지 않는다', t => {
  const { run, output, bibliography, manuscript } = fixture(t)
  writeFileSync(output, '기존 중간본')
  writeFileSync(manuscript, draft.replace('work', '누락'))
  assert.match(run('--force').stderr, /없는 키.*누락/)
  assert.equal(readFileSync(output, 'utf8'), '기존 중간본')
  assert.equal(readFileSync(bibliography, 'utf8'), bib)
})

test('본문이 외부 경로나 심볼릭 링크를 지정해도 외부 .bib은 명시적으로만 연다', t => {
  const { dir, manuscript } = fixture(t)
  const external = join(dir, 'external.bib')
  writeFileSync(external, bib)
  symlinkSync(external, join(dir, '원고', 'link.bib'))
  const read = fileReader(manuscript)
  assert.equal(read('refs\\내 서지.bib'), bib)
  for (const path of ['../external.bib', 'link.bib', 'https://example.com/a.bib', external]) {
    assert.throws(() => read(path), /--bib/)
  }
  assert.equal(fileReader(manuscript, external)('../external.bib'), bib)
})
