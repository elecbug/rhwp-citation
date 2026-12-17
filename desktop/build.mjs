import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepareDesktop, quickjsVersion as version } from './setup.ts'

const { prefix, env } = await prepareDesktop()
const { zipSync } = await import('fflate')
const { build } = await import('vite')
const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '..')
const work = resolve(here, 'build')
const out = resolve(here, 'out')
mkdirSync(out, { recursive: true })

const source = `quickjs-${version}`
function run(tool, args) {
  // MinGW's linker and windres can lose non-ASCII characters in absolute
  // paths. Keep the bundled toolchain relative to the build directory.
  const local = process.platform === 'win32' && prefix.startsWith(work + sep)
  const program = local ? relative(work, prefix + tool) : prefix + tool
  if (local && tool !== 'windres') {
    args.unshift('-no-canonical-prefixes')
    // A Windows account name can also make the default temp path non-ASCII.
    if (/[^\x00-\x7f]/.test(env.TMPDIR || env.TMP || env.TEMP || '')) args.unshift('-save-temps=cwd')
  }
  execFileSync(program, args, { cwd: work, env, stdio: 'inherit' })
}

const [lib] = await build({
  configFile: false, root, publicDir: false,
  resolve: { alias: { 'sync-fetch-undici': resolve(here, 'offline.ts') } },
  build: {
    write: false, target: 'es2022', minify: true,
    lib: { entry: resolve(here, 'picker.ts'), name: 'Picker', formats: ['iife'] },
  },
})
const code = lib.output.find(part => part.type === 'chunk')
// Citation.js binds console methods during initialization. The embedded
// engine has no terminal. Keep library diagnostics out of the user's files.
writeFileSync(resolve(work, 'picker.js'),
  'const console = Object.freeze({log(){}, debug(){}, info(){}, warn(){}, error(){}});\n' + code.code)

// Only the ECMAScript engine is linked. No QuickJS std/os modules or JS file APIs.
// Keep objects from different MinGW installations and compiler versions separate.
const compiler = createHash('sha256').update(prefix)
  .update(execFileSync(prefix + 'gcc', ['--version'], { env })).digest('hex').slice(0, 12)
const objects = []
for (const module of ['quickjs', 'libregexp', 'libunicode', 'cutils', 'dtoa']) {
  const obj = `${source}-${compiler}-${module}.o`
  if (!existsSync(resolve(work, obj))) {
    run('gcc', ['-Os', '-fwrapv', '-D_GNU_SOURCE', '-D__USE_MINGW_ANSI_STDIO=1',
      `-DCONFIG_VERSION="${version}"`, '-c', `${source}/${module}.c`, '-o', obj])
  }
  objects.push(obj)
}

// A 32-bit Win32 icon, with the same [1] mark as the browser app.
function icon(size) {
  const bytes = Buffer.alloc(40 + size * size * 4 + Math.ceil(size / 32) * 4 * size)
  bytes.writeUInt32LE(40)
  bytes.writeUInt32LE(size, 4)
  bytes.writeUInt32LE(size * 2, 8)
  bytes.writeUInt16LE(1, 12)
  bytes.writeUInt16LE(32, 14)
  const mark = ['1110000000111', '1000011000001', '1000111000001',
    '1000001000001', '1000001000001', '1000001000001', '1000001000001',
    '1000111110001', '1110000000111']
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + 0.5) * 16 / size, v = (y + 0.5) * 16 / size
    const corner = Math.hypot(Math.max(0, Math.abs(u - 8) - 5), Math.max(0, Math.abs(v - 8) - 5))
    const white = mark[Math.floor(v - 3.5)]?.[Math.floor(u - 1.5)] === '1'
    bytes.writeUInt32LE(corner > 3 ? 0 : white ? 0xffffffff : 0xff17594a, 40 + ((size - y - 1) * size + x) * 4)
  }
  return bytes
}
const sizes = [16, 32, 48, 64]
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
const icons = sizes.map((size, i) => {
  const bytes = icon(size), at = 6 + i * 16
  header[at] = header[at + 1] = size
  header.writeUInt16LE(1, at + 4)
  header.writeUInt16LE(32, at + 6)
  header.writeUInt32LE(bytes.length, at + 8)
  header.writeUInt32LE(offset, at + 12)
  offset += bytes.length
  return bytes
})
writeFileSync(resolve(work, 'picker.ico'), Buffer.concat([header, ...icons]))
const notices = [readFileSync(resolve(root, 'LICENSE'), 'utf8'), readFileSync(resolve(work, source, 'LICENSE'), 'utf8')]
const packages = new Set(Object.keys(code.modules).map(p => p.replaceAll('\\', '/')
  .match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))
for (const name of packages) {
  const dir = resolve(root, 'node_modules', name)
  const license = readdirSync(dir).find(f => /^licen[cs]e(\..*)?$/i.test(f))
  if (!license && ['@citation-js/name', '@citation-js/date'].includes(name)) {
    // These two packages declare MIT in package.json and share the core
    // author's MIT grant, but omit LICENSE.md from their published tarballs.
    const meta = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
    if (meta.license !== 'MIT') throw new Error('Check license for ' + name)
    notices.push(`${name} ${meta.version} — ${meta.author} (MIT, see @citation-js/core)`)
    continue
  }
  if (!license) throw new Error('Missing license for ' + name)
  notices.push(name + '\n' + readFileSync(resolve(dir, license), 'utf8'))
}
const licenses = Buffer.from(notices.join('\n\n').replace(/\r?\n/g, '\r\n'))
writeFileSync(resolve(work, 'licenses.txt'), licenses)
run('windres', ['-I.', '-i', '../app.rc', '-O', 'coff', '-o', 'app.res'])
const exe = 'rhwp-cite.exe'
run('g++', ['-std=c++17', '-finput-charset=UTF-8', '-Os', '-s', '-static',
  '-Wall', '-Wextra', '-DUNICODE', '-D_UNICODE', '-DNOMINMAX', '-DWIN32_LEAN_AND_MEAN',
  '-D_WIN32_WINNT=0x0A00', '-isystem', source, '-municode', '-mwindows',
  '-Wl,--stack,8388608', '../app.cpp', '../engine.cpp', '../windows.cpp', '../manuscript.cpp',
  '../suggestions.cpp', 'app.res',
  ...objects, '-lcomctl32', '-lshell32', '-lole32', '-lcomdlg32', '-lgdi32', '-luser32',
  '-limm32', '-loleaut32', '-loleacc', '-luuid', '-o', `../out/${exe}`])
const binary = readFileSync(resolve(out, exe))
const bundle = zipSync({
  [exe]: binary, 'LICENSES.txt': licenses,
  'README.md': readFileSync(resolve(here, 'README.md')),
  'paper.bib': readFileSync(resolve(root, 'examples/refs/paper.bib')),
})
writeFileSync(resolve(out, 'rhwp-cite-win64.zip'), bundle)
console.log(`${resolve(out, exe)} (${binary.length} bytes)\nSHA256 ${createHash('sha256').update(binary).digest('hex')}`)
