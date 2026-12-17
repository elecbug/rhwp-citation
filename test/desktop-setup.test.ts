import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { zipSync } from 'fflate'
import { download, unpack } from '../desktop/archives.ts'
import { distribution, probe } from '../desktop/setup.ts'

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'rhwp 빌드-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('빌드 호스트에 맞는 xPack 배포본을 선택하고 미지원 환경을 알린다', () => {
  for (const host of ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64']) {
    const { url, file, hash } = distribution(host)
    assert.ok(file.endsWith(host + (host === 'win32-x64' ? '.zip' : '.tar.gz')))
    assert.ok(url.endsWith('/' + file))
    assert.match(hash, /^[0-9a-f]{64}$/)
  }
  assert.throws(() => distribution('linux-ia32'), /MINGW_PREFIX/)
})

test('정상 캐시는 오프라인으로 재사용하고 손상된 파일만 다시 받는다', async t => {
  const dir = workspace(t)
  const file = join(dir, 'source.tar.xz')
  const sha = createHash('sha256').update('abcd').digest('hex')
  const source = t.mock.fn(async () => Readable.from(['ab', 'cd']))
  const fetchArchive = () => download('https://example.org/source', sha, file, source)
  await fetchArchive()
  await fetchArchive()
  assert.equal(source.mock.callCount(), 1)
  writeFileSync(file, 'bad')
  await fetchArchive()
  assert.equal(source.mock.callCount(), 2)
  assert.equal(readFileSync(file, 'utf8'), 'abcd')
})

test('해시가 틀리거나 전송이 끊기면 설치 파일과 임시 파일을 남기지 않는다', async t => {
  const dir = workspace(t)
  const file = join(dir, 'toolchain.zip')
  const url = 'https://example.org/zip'
  await assert.rejects(download(url, '0'.repeat(64), file,
    async () => Readable.from(['invalid'])), /SHA-256/)
  await assert.rejects(download(url, '0'.repeat(64), file, async () =>
    Readable.from((async function* () { yield 'part'; throw new Error('offline') })())), /offline/)
  assert.deepEqual(readdirSync(dir), [])
})

test('Windows ZIP을 여러 조각으로 풀고 설치 폴더 밖의 경로를 거부한다', async t => {
  const dir = workspace(t)
  const output = join(dir, 'toolchain')
  mkdirSync(output)
  const file = join(dir, 'pack.zip')
  const contents = randomBytes(300_000)
  writeFileSync(file, zipSync({ 'bin/g++.exe': contents, 'bin/empty': new Uint8Array() }))
  await unpack(file, output)
  assert.deepEqual(readFileSync(join(output, 'bin/g++.exe')), contents)
  assert.equal(readFileSync(join(output, 'bin/empty')).length, 0)
  writeFileSync(file, zipSync({ '../escape': contents }))
  await assert.rejects(unpack(file, output), /ZIP/)
  assert.equal(existsSync(join(dir, 'escape')), false)
})

test('gcc와 g++의 Windows x64 대상 및 windres를 모두 확인한다',
  { skip: process.platform === 'win32' }, t => {
    const dir = workspace(t)
    const prefix = join(dir, 'tool-')
    function tool(name: string, result: string) {
      writeFileSync(prefix + name, `#!/bin/sh\necho "${result}"\n`, { mode: 0o755 })
    }
    tool('gcc', 'x86_64-w64-mingw32')
    tool('g++', 'x86_64-w64-mingw32')
    assert.equal(probe(prefix), undefined)
    tool('windres', 'GNU windres')
    assert.equal(probe(prefix)?.prefix, prefix)
    tool('gcc', 'x86_64-linux-gnu')
    assert.equal(probe(prefix), undefined)
    tool('gcc', 'x86_64-w64-mingw32')
    tool('g++', 'i686-w64-mingw32')
    assert.equal(probe(prefix), undefined)
  })
