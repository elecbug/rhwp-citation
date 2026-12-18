import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { strToU8, unzipSync } from 'fflate'
import { downloadElectron, engineJobs, engineProfile, runTool, writeZip } from '../studio/build-tools.ts'

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'Studio 빌드 (test) '))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  return cwd
}

test('Studio 빌드의 기본 최적화와 병렬도는 로컬에서 조정할 수 있다', () => {
  assert.equal(engineProfile({}).CARGO_PROFILE_RELEASE_LTO, 'off')
  assert.ok(Number(engineProfile({}).CARGO_PROFILE_RELEASE_CODEGEN_UNITS) > 1)
  assert.equal(engineJobs({}, 4 * 1024 ** 3).CARGO_BUILD_JOBS, '1')
  assert.ok(Number(engineJobs({}, 8 * 1024 ** 3).CARGO_BUILD_JOBS) <= 2)
  assert.ok(Number(engineJobs({}, 32 * 1024 ** 3).CARGO_BUILD_JOBS) <= 4)
  const custom = {
    CARGO_BUILD_JOBS: '1', RAYON_NUM_THREADS: '3', CARGO_PROFILE_RELEASE_LTO: 'thin',
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16', CARGO_PROFILE_RELEASE_OPT_LEVEL: '2',
  }
  assert.deepEqual({ ...engineProfile(custom), ...engineJobs(custom) }, custom)
})

test('Studio 빌드는 도구의 종료까지 진행 상황을 알리고 종료 코드와 실행 실패를 구분한다', async t => {
  const cwd = await fixture(t)
  const logs: string[] = []
  t.mock.method(console, 'log', (line: string) => logs.push(line))
  t.mock.timers.enable({ apis: ['setInterval'] })
  const file = join(cwd, '빌드 결과 & 경로.js')
  await writeFile(file, 'process.exit(Number(process.argv[2]))')
  const success = runTool('검사', process.execPath, [file, '0'], { cwd })
  t.mock.timers.tick(15_000)
  assert.match(logs.at(-1)!, /검사 진행 중.*PID \d+/)
  await success
  assert.match(logs.at(-1)!, /검사 완료/)
  await assert.rejects(runTool('컴파일', process.execPath, [file, '7'], { cwd }), /컴파일 실패.*종료 코드 7/)
  await assert.rejects(runTool('변환', join(cwd, '없는 도구'), [], { cwd }), /변환 실행 실패.*ENOENT/)
  const count = logs.length
  t.mock.timers.tick(60_000)
  assert.equal(logs.length, count)
})

test('Electron 다운로드는 전송이 끊긴 경우만 중단하고 타이머를 정리한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const logs: string[] = []
  t.mock.method(console, 'log', (line: string) => logs.push(line))
  assert.equal(await downloadElectron(async () => 'cache'), 'cache')
  const stalled = downloadElectron(async ({ signal, getProgressCallback }) => {
    t.mock.timers.tick(90_000)
    await getProgressCallback({ transferred: 1048576, total: 3145728 })
    t.mock.timers.tick(45_000)
    assert.equal(signal.aborted, false)
    assert.match(logs.at(-1)!, /1 MiB \/ 3 MiB/)
    return new Promise<string>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      t.mock.timers.tick(75_000)
    })
  })
  await assert.rejects(stalled, /120초/)
  const count = logs.length
  t.mock.timers.tick(150_000)
  assert.equal(logs.length, count)
})

test('Windows ZIP은 여러 청크와 빈 파일을 보존하고 실패하면 이전 ZIP을 유지한다', async t => {
  const cwd = await fixture(t)
  const path = join(cwd, 'studio-12345678.zip')
  const alias = join(cwd, 'studio.zip')
  const files = {
    'studio.exe': new Uint8Array(2412345).map((_, i) => i % 251),
    'resources/글꼴.woff2': strToU8('이미 압축된 파일'),
    'empty': new Uint8Array(),
  }
  writeZip(path, { old: new Uint8Array() }, alias)
  writeZip(path, files, alias)
  const good = await readFile(path)
  assert.deepEqual({ ...unzipSync(good) }, files)
  assert.throws(() => writeZip(path, { ['a'.repeat(65536)]: new Uint8Array() }, alias))
  assert.deepEqual(await readFile(path), good)
  assert.deepEqual(await readFile(alias), good)
  assert.deepEqual((await readdir(cwd)).sort(), ['studio-12345678.zip', 'studio.zip'])
})
