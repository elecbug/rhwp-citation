import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const work = resolve(import.meta.dirname, 'build')
const target = 'x86_64-w64-mingw32'
export const quickjsVersion = '2026-06-04'
const quickjsHash = 'b376e839b322978313d929fd20663b11ba58b75df5a46c126dd19ea2fa70ad2a'

// Release checksums from @xpack-dev-tools/mingw-w64-gcc@15.2.0-2.1.
const version = '15.2.0-2'
const pack = `xpack-mingw-w64-gcc-${version}`
const hashes: Record<string, string> = {
  'win32-x64': '0e541c0df2569b2593a39143b0512a1663827d0b9ee52b5f8c73dc67d03774c2',
  'linux-x64': 'daf373cbea59bb04cc610cdc26ef98828eb5c5eee3407d448d3b26272fa816d5',
  'linux-arm64': '7c0a834acf1b33fd7f1931b3b2080c8eed2016fe85c183ccd0dbbe84d23df00a',
  'darwin-x64': 'f82340a331b932bdb285ddd2d7861a1d5405c80ebf09dd3308aca60637ad418c',
  'darwin-arm64': 'c8fc4519e966678c47f150aba13f4ca7cea563806137c6486920ebcda3f991d7',
}

export function distribution(host: string) {
  const hash = hashes[host]
  if (!hash) throw new Error(`${host}용 자동 다운로드를 지원하지 않습니다. Windows x64용 MinGW-w64를 준비하고 MINGW_PREFIX를 설정하세요.`)
  const file = `${pack}-${host}${host.startsWith('win32-') ? '.zip' : '.tar.gz'}`
  const url = `https://github.com/xpack-dev-tools/mingw-w64-gcc-xpack/releases/download/v${version}/${file}`
  return { file, url, hash }
}

// This entry point must work before the first npm ci in a fresh checkout.
function ensurePackages() {
  const modules = resolve(root, 'node_modules')
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  const packages = { ...manifest.dependencies, ...manifest.devDependencies }
  if (Object.entries(packages).every(([name, version]) => {
    const meta = resolve(modules, name, 'package.json')
    return existsSync(meta) && JSON.parse(readFileSync(meta, 'utf8')).version === version
  })) return
  const npm = process.env.npm_execpath
  if (!npm) throw new Error('필요한 패키지를 설치하려면 npm run desktop:setup을 실행하세요.')
  console.log('npm 패키지 준비 중')
  const args = existsSync(modules) ? ['install', '--no-save'] : ['ci']
  execFileSync(process.execPath, [npm, ...args, '--include=dev', '--no-audit', '--no-fund'],
    { cwd: root, stdio: 'inherit' })
}

export function probe(prefix: string) {
  const env = { ...process.env }
  // The GCC driver and windres must also find their subprocesses and DLLs.
  if (/[/\\]/.test(prefix)) {
    prefix = resolve(root, prefix) + (/[/\\]$/.test(prefix) ? sep : '')
    env.PATH = dirname(prefix + 'gcc') + delimiter + (process.env.PATH ?? '')
  }
  for (const tool of ['gcc', 'g++', 'windres']) {
    const args = tool === 'windres' ? ['--version'] : ['-dumpmachine']
    const result = spawnSync(prefix + tool, args, { env, encoding: 'utf8', windowsHide: true })
    if (result.status !== 0 || (tool !== 'windres' && result.stdout.trim() !== target)) return
  }
  return { prefix, env }
}

async function toolchain() {
  const custom = process.env.MINGW_PREFIX
  if (custom !== undefined) {
    const selected = probe(custom)
    if (!selected) throw new Error(`MINGW_PREFIX="${custom}" 설정으로 Windows x64용 gcc, g++, windres를 찾을 수 없습니다.`)
    return selected
  }
  const system = probe(target + '-') ?? (process.platform === 'win32' && probe(''))
  if (system) return system

  const host = `${process.platform}-${process.arch}`
  const { url, hash, file } = distribution(host)
  const dir = resolve(work, `mingw-${version}-${host}`)
  const prefix = resolve(dir, 'bin', target + '-')
  const cached = probe(prefix)
  if (cached) return cached

  const { download, unpack } = await import('./archives.ts')
  const temp = mkdtempSync(resolve(work, '.mingw-'))
  try {
    const archive = resolve(temp, file)
    await download(url, hash, archive)
    console.log(`MinGW-w64 압축 해제 중  ${host}`)
    await unpack(archive, temp)
    if (existsSync(dir)) renameSync(dir, resolve(temp, 'old'))
    renameSync(resolve(temp, pack), dir)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  const installed = probe(prefix)
  if (!installed) throw new Error(`MinGW-w64 실행 실패  ${dir}`)
  return installed
}

export async function prepareDesktop() {
  mkdirSync(work, { recursive: true })
  ensurePackages()
  const tools = await toolchain()
  console.log(`Windows x64 빌드 도구  ${tools.prefix}{gcc,g++,windres}`)
  const { download, unpack } = await import('./archives.ts')
  const file = `quickjs-${quickjsVersion}.tar.xz`
  const archive = resolve(work, file)
  await download(`https://bellard.org/quickjs/${file}`, quickjsHash, archive)
  // Do not replace source files that another build may have open on Windows.
  const ready = resolve(work, `quickjs-${quickjsVersion}`, '.ready')
  if (!existsSync(ready) || readFileSync(ready, 'utf8') !== quickjsHash) {
    await unpack(archive, work)
    writeFileSync(ready, quickjsHash)
  }
  return tools
}

if (import.meta.main) {
  await prepareDesktop()
  console.log('준비 완료. Windows 도우미를 빌드하려면 npm run desktop:build를 실행하세요.')
}
