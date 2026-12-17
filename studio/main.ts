import { app, BrowserWindow, dialog, ipcMain, net, protocol, session } from 'electron'
import { watchFile, unwatchFile } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bibliographyPath, readFileBytes, referenceName, suggestedName, writeDocument } from './files.ts'
import { normalizePath } from '../src/markers.ts'
import type { Library, SaveRequest } from './bridge.ts'

const base = 'citation://studio/'
const entry = base + 'index.html'
const directory = join(app.getAppPath(), 'ui')
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' blob: data:", "img-src 'self' blob: data:", "font-src 'self' data: blob:",
  "worker-src 'self' blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ')

protocol.registerSchemesAsPrivileged([{
  scheme: 'citation', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

async function asset(request: Request) {
  const url = new URL(request.url)
  const part = decodeURIComponent(url.pathname.slice(1))
  const path = resolve(directory, part)
  if (url.host !== 'studio' || request.method !== 'GET' || !path.startsWith(directory + sep) ||
      /[\\:\x00]/u.test(part)) return new Response(null, { status: 403 })
  try {
    const response = await net.fetch(pathToFileURL(path).href)
    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', policy)
    if (path.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm')
    return new Response(response.body, { status: response.status, headers })
  } catch {
    return new Response(null, { status: 404 })
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 970, minHeight: 660,
    backgroundColor: '#e7ebee', title: 'rhwp Citation Studio', show: false,
    icon: join(app.getAppPath(), 'icon.png'),
    webPreferences: {
      preload: join(app.getAppPath(), 'preload.cjs'), nodeIntegration: false,
      sandbox: true, contextIsolation: true, webSecurity: true, webviewTag: false,
    },
  })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('will-attach-webview', event => event.preventDefault())
  let active: string | undefined
  let example = false
  let pending: { id: number, path: string, example: boolean } | undefined
  let sequence = 0
  let manual: string | undefined
  let watched: string | undefined
  let allowClose = false

  function watch(path?: string) {
    if (watched === path) return
    if (watched) unwatchFile(watched)
    watched = path
    if (path) watchFile(path, { interval: 750, persistent: false }, () => {
      if (!win.isDestroyed() && watched === path) win.webContents.send('manuscript:bib-changed')
    })
  }

  function trusted(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
    return event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame &&
      event.senderFrame.url === entry
  }
  function handle<T extends unknown[]>(name: string, fn: (...args: T) => Promise<unknown>) {
    ipcMain.handle('manuscript:' + name, (event, ...args) => {
      if (!trusted(event)) throw new Error('허용되지 않은 화면입니다.')
      return fn(...args as T)
    })
  }

  handle('open', async (demo: boolean) => {
    const path = demo ? join(app.getAppPath(), 'example', 'paper.hwp') :
      (await dialog.showOpenDialog(win, {
        title: '한글 원고 열기', properties: ['openFile'],
        filters: [{ name: '한글 문서', extensions: ['hwp', 'hwpx'] }],
      })).filePaths[0]
    if (!path) return null
    const actual = await realpath(path)
    const bytes = await readFileBytes(actual)
    pending = { id: ++sequence, path: actual, example: demo }
    return { id: pending.id, name: basename(actual), bytes, example: demo }
  })

  // Bind paths only after Studio accepted the new document.
  handle('activate', async (id: number | null) => {
    if (id !== null && id !== pending?.id) throw new Error('열려 있는 원고가 바뀌었습니다.')
    active = id === null ? undefined : pending!.path
    example = !!active && !!pending?.example
    manual = undefined
    pending = undefined
    watch()
  })

  async function readBib(path: string): Promise<Library> {
    const bytes = await readFileBytes(path, true)
    watch(path)
    return { name: basename(path), bytes, marker: referenceName(active, path) }
  }

  handle('choose-bib', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'BibTeX 서지 열기', properties: ['openFile'],
      filters: [{ name: 'BibTeX', extensions: ['bib'] }],
    })
    if (!filePaths[0]) return null
    const path = await realpath(filePaths[0])
    const result = await readBib(path)
    manual = path
    return result
  })

  handle('bib', async (marker: string) => {
    if (typeof marker !== 'string' || marker.length > 4096) throw new Error('서지 경로를 확인하세요.')
    if (manual && (!marker || basename(normalizePath(marker)).normalize() === basename(manual).normalize()))
      return readBib(manual)
    if (!active || !marker) throw new Error('‘서지 열기’에서 이 원고에 쓸 .bib을 선택하세요.')
    const path = await bibliographyPath(active, marker)
    return readBib(path)
  })

  handle('save', async ({ kind, name, format, bytes }: SaveRequest) => {
    const filename = suggestedName(name, kind, format)
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: kind === 'compiled' ? '조판본 저장' : '원본 저장',
      defaultPath: active && !example ? join(dirname(active), filename) : filename,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (canceled || !filePath) return null
    const path = filePath.toLowerCase().endsWith('.' + format) ? filePath : filePath + '.' + format
    if (path !== filePath) {
      const answer = await dialog.showMessageBox(win, {
        type: 'question', message: `${basename(path)} 파일로 저장할까요?`,
        detail: '같은 이름의 파일이 있으면 덮어씁니다.', buttons: ['취소', '저장'], cancelId: 0,
      })
      if (answer.response !== 1) return null
    }
    await writeDocument(path, bytes, kind, format, active)
    if (kind === 'source') {
      active = await realpath(path)
      example = false
    }
    return basename(path)
  })

  handle('confirm', async () => {
    const answer = await dialog.showMessageBox(win, {
      type: 'question', message: '변경한 원본을 저장할까요?',
      detail: '조판본에만 저장하면 인용 키와 서지 경로가 남지 않습니다.',
      buttons: ['원본 저장', '변경 사항 버리기', '취소'], defaultId: 0, cancelId: 2,
    })
    return ['save', 'discard', 'cancel'][answer.response]
  })
  ipcMain.on('manuscript:close', event => {
    if (trusted(event)) {
      allowClose = true
      win.close()
    }
  })
  win.on('close', event => {
    if (allowClose || win.webContents.isCrashed() || win.webContents.getURL() !== entry) return
    event.preventDefault()
    win.webContents.send('manuscript:request-close')
  })
  win.on('closed', () => watch())
  win.once('ready-to-show', () => win.show())
  void win.loadURL(entry)
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('io.github.elecbug.rhwp-citation-studio')
  protocol.handle('citation', asset)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, decide) => decide(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.on('will-download', event => event.preventDefault())
  createWindow()
})
app.on('window-all-closed', () => app.quit())
