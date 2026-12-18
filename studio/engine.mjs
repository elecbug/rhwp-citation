import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { download, unpack } from '../desktop/archives.ts'
import { engineJobs, engineProfile, runTool } from './build-tools.ts'

// The released npm core has no Canvas2D fallback for Hancom equation glyphs.
// Pin Studio and its WASM together. Keep the changes to upstream reviewable.
const commit = 'f585f7f4fae0d212b25858671fc8475d0bb698b9'
const rust = '1.93.1'
const bindgen = '0.2.127'
const work = join(import.meta.dirname, 'build')
const buildLabel = 'studio/build'
const patch = ['equations', 'columns', 'editing', 'images', 'footers', 'print', 'typography', 'citation-view'].map(name =>
  readFileSync(join(import.meta.dirname, 'patches', name + '.patch'), 'utf8').replaceAll('\r\n', '\n')
).join('')
const revision = createHash('sha256').update([commit, rust, bindgen, buildLabel, patch].join('\n')).digest('hex').slice(0, 12)
export const version = '0.9.2+' + commit.slice(0, 8) + '.' + revision
export const engineId = revision.slice(0, 8)
export const upstream = join(work, 'rhwp-' + revision)
export const core = join(upstream, 'pkg')

async function source() {
  mkdirSync(upstream, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: upstream, encoding: 'utf8' }).trim()
  if (!existsSync(join(upstream, '.git'))) {
    git('init', '-q')
    git('config', 'core.autocrlf', 'false')
    if (process.platform === 'win32') git('config', 'core.longpaths', 'true')
    git('remote', 'add', 'origin', 'https://github.com/edwardkim/rhwp.git')
    git('config', 'remote.origin.promisor', 'true')
    git('config', 'remote.origin.partialclonefilter', 'blob:none')
  }
  if (!existsSync(join(upstream, 'rust-toolchain.toml'))) {
    console.log('rhwp 소스를 받는 중  ' + commit)
    await runTool('rhwp 커밋 받기', 'git', ['fetch', '--depth=1', '--no-tags', '--filter=blob:none', 'origin', commit], { cwd: upstream })
    // Cargo reads the manifests of all workspace members, even for --lib.
    git('sparse-checkout', 'set', 'src', 'crates', 'vendor', 'data/font-metrics', 'saved', 'licenses',
      'tools/rhwp-subsecond', 'bindings/Native', 'tools/batch-convert', 'tools/llm_verifier/verdict_protocol',
      'tools/llm_verifier/claim_bind', 'tools/llm_verifier/criteria_decomp',
      'rhwp-studio/src', 'rhwp-studio/public', 'rhwp-shared', 'npm/editor', 'assets/fonts', 'assets/font-rules', 'assets/licenses')
    await runTool('rhwp 소스 받기', 'git', ['checkout', '--detach', commit], { cwd: upstream })
  }
  if (git('rev-parse', 'HEAD') !== commit) throw new Error('rhwp Studio의 고정 커밋을 확인하세요.')
  // A build interrupted after the patch was applied can resume without a reset.
  const apply = git('diff', '--cached', '--name-only') ? ['--reverse', '--check'] : ['--index', '--whitespace=error']
  execFileSync('git', ['apply', ...apply, '-'], { cwd: upstream, input: patch })
}

// SHA-256 for rustup 1.29.3 and wasm-bindgen-cli 0.2.127 release artifacts.
// Use the GNU Windows toolchain with its own linker, without changing PATH
// or installing a toolchain into the user's Rust environment.
const hosts = {
  'win32-x64': ['x86_64-pc-windows-gnu', 'f6289656ce42e1099f3cbc6f10ef6321dfde54773faf599dd36fd3b1f07d9103',
    'x86_64-pc-windows-msvc', 'fd52ef9896cbb0f4f59ef115bdf2f4664a76d716b6201c35e5936018ad680cfc'],
  'linux-x64': ['x86_64-unknown-linux-gnu', 'b1c8cb14e30889e7e2999e6b69e62d9e9b9ffc0f4df8180564d306d9680e6c55',
    'x86_64-unknown-linux-musl', '61d4a7dc85acfa0d2354ccc0b8361928c7e52a746d17f28ebaa795ed3dc1614a'],
  'linux-arm64': ['aarch64-unknown-linux-gnu', '9f608c142e0e38a78957d0661ba1dfaf0b6fb37184cfaa4b9a0aa57af6184282',
    'aarch64-unknown-linux-musl', '699ddbb724ece16f912b73a98b5341a75f4b8c7886ce152d40dbe09f694e46c7'],
  'darwin-x64': ['x86_64-apple-darwin', 'bc107f1fb0228de7fa32413c89c1b305cea9cd256e94b01150cd054128145429',
    'x86_64-apple-darwin', '81049c79f4e283e1725e6582a0528af1301a70ad23add1df1c4d042ec825263d'],
  'darwin-arm64': ['aarch64-apple-darwin', '63752a1919a3a4793173ec70f8f212621a7ce38ba6a246095984482f4de20f9f',
    'aarch64-apple-darwin', 'cd93e691eb5953ace5d8ffce52a20b024077a3dac3e2215b8224136b0efb7585'],
}

async function tools(profile) {
  const platform = process.platform + '-' + process.arch
  if (!hosts[platform]) throw new Error('지원하지 않는 Studio 빌드 환경  ' + platform)
  const [host, rustupHash, cliHost, cliHash] = hosts[platform]
  const dir = join(work, 'rust')
  const exe = process.platform === 'win32' ? '.exe' : ''
  const cargoHome = join(dir, 'cargo')
  const env = {
    ...process.env, ...profile, ...engineJobs(process.env),
    CARGO_HOME: cargoHome, RUSTUP_HOME: join(dir, 'rustup'), RUSTUP_TOOLCHAIN: rust,
    CARGO_TARGET_DIR: join(upstream, 'target'), RUSTUP_INIT_SKIP_PATH_CHECK: 'yes',
  }
  // Keep the build user's absolute home directory out of WASM panic messages.
  // Cargo's encoded form preserves spaces in the Windows checkout path.
  if (!env.CARGO_ENCODED_RUSTFLAGS && !env.RUSTFLAGS)
    env.CARGO_ENCODED_RUSTFLAGS = `--remap-path-prefix=${work}=${buildLabel}`
  const pathKey = Object.keys(env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH'
  env[pathKey] = join(cargoHome, 'bin') + delimiter + (env[pathKey] ?? '')
  const opts = { cwd: upstream, env }
  const cargo = join(cargoHome, 'bin', 'cargo' + exe)
  const toolchain = join(env.RUSTUP_HOME, 'toolchains', rust + '-' + host)
  if (!existsSync(cargo) || !existsSync(join(toolchain, 'lib/rustlib/wasm32-unknown-unknown/lib'))) {
    mkdirSync(dir, { recursive: true })
    const init = 'rustup-init' + exe
    const path = join(dir, init)
    await download(`https://static.rust-lang.org/rustup/archive/1.29.3/${host}/${init}`, rustupHash, path)
    chmodSync(path, 0o755)
    await runTool('Rust 빌드 도구 설치', path, ['-y', '--no-modify-path', '--default-host', host, '--default-toolchain', rust,
      '--profile', 'minimal', '--target', 'wasm32-unknown-unknown'], opts)
  }
  const name = `wasm-bindgen-${bindgen}-${cliHost}`
  const file = join(dir, name + '.tar.gz')
  const cli = join(dir, name, 'wasm-bindgen' + exe)
  if (!existsSync(cli)) {
    await download(`https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${bindgen}/${name}.tar.gz`, cliHash, file)
    await unpack(file, dir)
  }
  return { cargo, cli, opts }
}

export async function prepareEngine() {
  console.log('[Studio] rhwp 엔진 확인 · ' + version)
  await source()
  const profile = engineProfile(process.env)
  const key = JSON.stringify({ revision, profile })
  const wasm = join(upstream, 'target/wasm32-unknown-unknown/release/rhwp.wasm')
  const ready = join(core, '.ready')
  if (existsSync(ready) && readFileSync(ready, 'utf8') === key &&
      ['rhwp.js', 'rhwp_bg.wasm', 'rhwp.d.ts'].every(file => existsSync(join(core, file)))) {
    console.log('[Studio] 빌드된 rhwp 엔진 재사용')
    return
  }
  if (!readFileSync(join(upstream, 'Cargo.lock'), 'utf8').includes(`name = "wasm-bindgen"\nversion = "${bindgen}"`)) {
    throw new Error('rhwp와 wasm-bindgen 버전이 다릅니다.')
  }
  const { cargo, cli, opts } = await tools(profile)
  console.log(`[Studio] Cargo 병렬 작업 수 ${opts.env.CARGO_BUILD_JOBS} · 마지막 rhwp 컴파일은 수 분이 걸릴 수 있습니다.`)
  // Only the cdylib goes to wasm-bindgen. Skip the extra Rust library archive.
  await runTool('rhwp 컴파일', cargo, ['rustc', '--locked', '--lib', '--package', 'rhwp',
    '--crate-type=cdylib', '--target', 'wasm32-unknown-unknown', '--release'], opts)
  rmSync(ready, { force: true })
  await runTool('WebAssembly 변환', cli, ['--target', 'web', '--out-dir', core, wasm], opts)
  writeFileSync(ready, key)
}
