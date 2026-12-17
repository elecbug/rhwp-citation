import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { build, normalizePath } from 'vite'
import { unzipSync, zipSync } from 'fflate'
import { createCanvas } from '@napi-rs/canvas'

// Only this opt-in build needs Git, Studio, or Electron. Reuse the exact WASM
// package that powers the CLI, without compiling Rust or tracking a fork.
const version = '0.9.2'
const commit = 'c5208776a4d6c53eb228ad240a5253f79934eb19'
const here = import.meta.dirname
const root = resolve(here, '..')
const ui = join(here, 'renderer')
const work = join(here, 'build')
const upstream = join(work, 'upstream')
const studio = join(upstream, 'rhwp-studio')
const app = join(work, 'app')
const assets = join(work, 'public')
const require = createRequire(import.meta.url)
const pkg = require('./package.json')
const core = join(root, 'node_modules/@rhwp/core')
const mode = process.argv[2]
const options = { cwd: here, stdio: 'inherit' }

function prepare() {
  if (require('@rhwp/core/package.json').version !== version) throw new Error('Studio와 @rhwp/core의 버전이 다릅니다.')
  mkdirSync(work, { recursive: true })
  if (!existsSync(join(upstream, '.git'))) {
    execFileSync('git', ['clone', '--filter=blob:none', '--depth=1', '--branch', 'v' + version, '--single-branch',
      '--no-checkout', 'https://github.com/edwardkim/rhwp.git', upstream], options)
  }
  const git = (...args) => execFileSync('git', ['-C', upstream, ...args], { encoding: 'utf8' }).trim()
  if (git('rev-parse', 'HEAD') !== commit) throw new Error('rhwp Studio의 고정 커밋을 확인하세요.')
  if (!existsSync(join(studio, 'src/main.ts')) || !existsSync(join(upstream, 'src/renderer/square_gradient.sksl'))) {
    git('sparse-checkout', 'set', 'rhwp-studio/src', 'rhwp-studio/public', 'assets/fonts', 'rhwp-shared', 'npm/editor', 'src/renderer')
    git('checkout', '--detach', commit)
  }
  const lock = createHash('sha256').update(readFileSync(join(here, 'package-lock.json'))).digest('hex')
  const marker = join(here, 'node_modules/.studio-lock')
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== lock ||
      !existsSync(join(here, 'node_modules/electron/index.js'))) {
    execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], options)
    writeFileSync(marker, lock)
  }
}

function windowIcon() {
  const canvas = createCanvas(256, 256)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#172f3b'
  ctx.beginPath()
  ctx.roundRect(4, 4, 248, 248, 54)
  ctx.fill()
  ctx.strokeStyle = '#84e6d1'
  ctx.lineWidth = 15
  ctx.beginPath()
  ctx.moveTo(86, 59)
  ctx.lineTo(56, 59)
  ctx.lineTo(56, 197)
  ctx.lineTo(86, 197)
  ctx.moveTo(170, 59)
  ctx.lineTo(200, 59)
  ctx.lineTo(200, 197)
  ctx.lineTo(170, 197)
  ctx.stroke()
  ctx.strokeStyle = '#fff'
  ctx.beginPath()
  ctx.moveTo(101, 105)
  ctx.lineTo(132, 84)
  ctx.lineTo(132, 175)
  ctx.moveTo(100, 175)
  ctx.lineTo(161, 175)
  ctx.stroke()
  return canvas.toBuffer('image/png')
}

async function bundle() {
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', here], options)
  await build({
    configFile: false, root: here, publicDir: false,
    build: {
      target: 'node22', outDir: app, emptyOutDir: true, minify: false,
      lib: { entry: join(here, 'main.ts'), formats: ['es'], fileName: () => 'main.mjs' },
      rolldownOptions: { external: [/^node:/, /^electron$/] },
    },
  })
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: pkg.name, productName: 'rhwp Citation Studio', version: pkg.version, main: 'main.mjs', type: 'module',
  }))
  cpSync(join(here, 'preload.cjs'), join(app, 'preload.cjs'))
  writeFileSync(join(app, 'icon.png'), windowIcon())
  for (const name of ['paper.hwp', 'refs/paper.bib']) cpSync(join(root, 'examples', name), join(app, 'example', name))
  for (const name of ['theme-init.js', 'locale-init.js', 'favicon.ico', 'icons', 'images', 'print.html']) {
    cpSync(join(studio, 'public', name), join(assets, name), { recursive: true })
  }
  cpSync(join(upstream, 'assets/fonts'), join(assets, 'fonts'), { recursive: true })
  const main = normalizePath(join(studio, 'src/main.ts'))
  await build({
    configFile: false, root: studio, publicDir: assets, base: './',
    // Studio normally occupies the whole window. Its format bar needs the
    // editor pane's width when the proof and library are beside it.
    css: { postcss: { plugins: [{
      postcssPlugin: 'studio-pane-width',
      AtRule: { media(rule) {
        if (!rule.source?.input.file?.endsWith('style-bar.css')) return
        rule.name = 'container'
        rule.params = 'editor-pane ' + rule.params.split(/,\s*/).map(query => '(' + query + ')').join(' or ')
      } },
    }] } },
    define: {
      __APP_VERSION__: JSON.stringify(version), __RHWP_DISABLE_EXTERNAL_WEBFONTS__: true,
      __RHWP_HWPCTRL__: false, __RHWP_AI__: false,
    },
    resolve: { alias: {
      '@': join(studio, 'src'), '@wasm': core, '@citation': ui, '../../pkg/rhwp.js': join(core, 'rhwp.js'),
      '#csl-styles': join(root, 'styles/browser.ts'),
    } },
    plugins: [{
      name: 'rhwp-citation-host',
      // The desktop transport must exist before Studio runs. Keep Studio's
      // plugin allowlist intact, adding just our statically bundled plugin.
      enforce: 'pre',
      transform(source, id) {
        if (normalizePath(id) === normalizePath(join(studio, 'src/core/wasm-bridge.ts'))) {
          // The second canvas uses the same per-paint font resolver as Studio.
          return source + '\nexport { withCanvasFontResolution };\n'
        }
        if (normalizePath(id) !== main) return
        const hook = 'async function resolvePlugin(id: string): Promise<StudioPlugin> {'
        const fontPrompt = 'if (!options.suppressDialogs && !options.suppressLocalFontPrompt)'
        if (!source.includes(hook) || !source.includes(fontPrompt)) throw new Error('Studio 연결 위치가 달라졌습니다.')
        // This offline shell has no permission to enumerate system fonts.
        // Keep Studio's built-in fallback fonts; never prompt to scan the OS.
        return "import '@citation/index.ts';\nimport { citationPlugin } from '@citation/plugin.ts';\n" +
          source.replace(hook, hook + "\n  if (id === 'citation') return citationPlugin;")
            .replace(fontPrompt, 'if (!desktopTransport && !options.suppressDialogs && !options.suppressLocalFontPrompt)')
      },
    }],
    build: {
      outDir: join(app, 'ui'), emptyOutDir: true, target: 'es2024', chunkSizeWarningLimit: 3400,
      rolldownOptions: {
        output: { codeSplitting: { groups: [
          { name: 'rhwp', test: /node_modules[\\/]@rhwp[\\/]/ },
          { name: 'citeproc', test: /node_modules[\\/]citeproc[\\/]/ },
        ] } },
      },
    },
  })
  const licenseDir = join(app, 'licenses')
  cpSync(join(root, 'LICENSE'), join(licenseDir, 'LICENSE'))
  for (const name of ['LICENSE', 'THIRD_PARTY_LICENSES.md']) cpSync(join(upstream, name), join(licenseDir, 'rhwp', name))
  for (const name of readdirSync(join(root, 'styles')).filter(name => /\.(md|csl)$/.test(name))) {
    cpSync(join(root, 'styles', name), join(licenseDir, 'styles', name))
  }
  const packages = Object.entries(require('../package-lock.json').packages)
    .filter(([name, info]) => name && !info.dev && !name.includes('@napi-rs/')).map(([name]) => join(root, name))
  packages.push(join(here, 'node_modules/@noble/hashes'), join(here, 'node_modules/canvaskit-wasm'))
  for (const dir of packages.filter(existsSync)) {
    const name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name
    const files = readdirSync(dir).filter(file => /^(?:li[cs]en[cs]e|copying|notice)/i.test(file))
    if (!files.length && ['@citation-js/date', '@citation-js/name'].includes(name)) {
      cpSync(join(root, 'node_modules/@citation-js/core/LICENSE.md'), join(licenseDir, name, 'LICENSE.md'))
    }
    for (const file of files) {
      cpSync(join(dir, file), join(licenseDir, name, file), { recursive: true })
    }
  }
}

async function windowsPackage() {
  const { downloadArtifact } = await import('@electron/get')
  const version = pkg.devDependencies.electron
  const checksums = require('electron/checksums.json')
  const filename = `electron-v${version}-win32-x64.zip`
  const archive = await downloadArtifact({ version, artifactName: 'electron', platform: 'win32', arch: 'x64', checksums })
  const data = readFileSync(archive)
  if (createHash('sha256').update(data).digest('hex') !== checksums[filename]) throw new Error('Electron 체크섬 불일치')
  const files = unzipSync(data)
  files['rhwp-citation-studio.exe'] = files['electron.exe']
  delete files['electron.exe']
  delete files['resources/default_app.asar']
  for (const name of readdirSync(app, { recursive: true })) {
    const path = join(app, name)
    if (lstatSync(path).isFile()) files['resources/app/' + relative(app, path).split(sep).join('/')] = readFileSync(path)
  }
  files['README.md'] = readFileSync(join(here, 'README.md'))
  const out = join(here, 'out')
  mkdirSync(out, { recursive: true })
  const target = join(out, 'rhwp-citation-studio-win64.zip')
  writeFileSync(target, zipSync(files, { level: 5 }))
  console.log('Windows x64', target)
}

prepare()
if (mode !== 'setup') await bundle()
if (mode === 'win32') await windowsPackage()
if (mode === 'start' || mode === 'test') {
  execFileSync(process.execPath, [require.resolve('electron/install.js')], options)
  const electron = require('electron')
  if (mode === 'test') {
    const { testApp } = await import('./test.mjs')
    await testApp(electron, app)
  } else {
    const child = spawn(electron, [app], options)
    child.on('exit', code => { process.exitCode = code ?? 1 })
  }
}
