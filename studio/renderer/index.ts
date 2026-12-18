import { HwpDocument } from '@rhwp/core'
import { loadWebFonts } from '@/core/font-loader'
import { compose, type Plan } from './composition.ts'
import { utf8 } from '../../src/compiler.ts'
import { charCount, normalizePath } from '../../src/markers.ts'
import type { Draft, Format, Library } from '../bridge.ts'
import { appendReferences, insertCitation, jump, markerPath, navigateLabel, newManuscript, setLabels } from './plugin.ts'
import { citationLabels } from './labels.ts'
import { connect, sameRevision, type CommandResult, type State } from './transport.ts'
import { button, describe, editorRoot, get, input, notice, settings, status, toast } from './ui.ts'
import { display } from './pages.ts'
import { libraryPanel } from './library.ts'
import { setupPanes } from './panes.ts'

const files = window.manuscript
const stage = get('stage')
const layoutPanes = setupPanes()
const settingsBox = get('settings') as HTMLDetailsElement
let current: State | undefined
let source: { revision: State, bytes: Uint8Array } | undefined
let result: { revision: State, plan: Plan, bib: string } | undefined
let library: Library | undefined
let chosen = false
let example = false
let busy = false
let ready = false
let composing = false
let generation = 0
let timer: number
const compact = button('compact')
let folded = true
try { folded = localStorage.getItem('citation.foldKeys') !== 'false' } catch { /* Session only. */ }
compact.setAttribute('aria-pressed', String(folded))

// Keep only the editor's source-to-label map across a failed compilation.
// A half-typed command must not expand every earlier key in the manuscript.
// Never reuse output bytes or source offsets from an earlier revision.
let numbering: {
  marker: string, name: string, bib: string, referenceKeys: string[], labels: Map<string, string>
} | undefined
function updateLabels() {
  setLabels(folded ? numbering?.labels : undefined)
}

function showTip(source?: string) {
  const tip = get('tip')
  if (source) {
    const code = document.createElement('code')
    code.textContent = source
    tip.replaceChildren(code, ' · 키 접기를 끄면 직접 편집할 수 있습니다.')
    if (get('panel').hidden) toast(source)
  } else if (stage.dataset.view === 'preview') {
    tip.textContent = '쪽의 인용 번호를 누르면 원본에서 해당 키를 찾습니다.'
  } else {
    tip.textContent = folded
      ? '초록색 번호를 누르면 키가 선택됩니다. ＋ 인용으로 바꾸세요. [1+]는 여러 문헌입니다.'
      : '본문에 커서를 두고 ＋ 인용을 누르세요. 인용 안에서는 현재 키만 바뀝니다.'
  }
}
const books = libraryPanel(key => {
  if (!current?.canNativeSave || busy) return
  if (stage.dataset.view === 'preview') {
    show('split')
    toast('원본에서 인용할 위치를 클릭한 후 ＋ 인용을 누르세요.')
    return
  }
  try {
    insertCitation(key, folded)
  } catch (error) {
    toast(describe(error))
  }
})

let firstView = true
function fitEditor() {
  const scroller = editorRoot.querySelector<HTMLElement>('#scroll-container')
  const atTop = firstView || scroller?.scrollTop === 0
  window.rhwpStudio.automation.execute('view:zoom-fit-width')
  // rhwp zooms around the center. Opening the editor from a narrow split
  // pane can otherwise move the first paragraph above the viewport.
  if (atTop && scroller) scroller.scrollTop = 0
  firstView = false
}

function show(view: string) {
  stage.dataset.view = view
  compact.hidden = view === 'preview'
  books.showNumbers(folded && view !== 'preview')
  layoutPanes()
  editorRoot.inert = view === 'preview'
  for (const item of document.querySelectorAll<HTMLButtonElement>('#cit-views button'))
    item.setAttribute('aria-pressed', String(item.dataset.view === view))
  showTip()
  if (view === 'preview') get('pages').focus({ preventScroll: true })
  window.dispatchEvent(new Event('resize'))
  if (view !== 'preview') fitEditor()
}
function sidebar(visible: boolean) {
  get('panel').hidden = !visible
  layoutPanes()
  button('toggle').setAttribute('aria-pressed', String(visible))
  window.dispatchEvent(new Event('resize'))
}
let lastWidth = 0
new ResizeObserver(([entry]) => {
  const width = Math.floor(entry.contentRect.width)
  if (ready && width !== lastWidth && stage.dataset.view !== 'preview') fitEditor()
  lastWidth = width
}).observe(editorRoot)
function updateActions() {
  const disabled = !ready || busy
  compact.disabled = disabled || !current?.canNativeSave
  for (const name of ['new', 'demo', 'open', 'reload', 'bib', 'append']) button(name).disabled = disabled
  button('save').disabled = disabled || !current?.canNativeSave
  button('output').disabled = disabled || !current || !result || !sameRevision(current, result.revision)
  if (current) {
    get('name').textContent = current.fileName || '새 문서'
    get('name').title = current.fileName
    get('dirty').hidden = !current.dirty
    get('sample').hidden = !example
  }
}
function resetDocument(state: State, draft?: Draft) {
  current = state
  firstView = true
  numbering = undefined
  updateLabels()
  example = !!draft?.example
  source = draft ? { revision: state, bytes: draft.bytes } : undefined
  chosen = false
  library = undefined
  input('search').value = ''
  get('pages').scrollTop = 0
  get('append').hidden = true
  display()
  books.show()
  schedule()
}

async function snapshot(state: State) {
  if (source && sameRevision(source.revision, state)) return source.bytes
  if (!state.canNativeSave || !state.format) throw new Error('암호 없는 HWP 또는 HWPX 원고를 여세요.')
  return studio.export(state.format, state, async bytes => {
    source = { revision: state, bytes }
    return bytes
  })
}

// The preview and its save button always refer to exactly the same bytes.
// A keystroke, style change or watcher event invalidates the button at once.
function schedule(delay = 0) {
  result = undefined
  updateActions()
  window.clearTimeout(timer)
  const id = ++generation
  status('인용 확인 중…', 'pending')
  if (!composing) timer = window.setTimeout(() => void refresh(id), delay)
}

async function refresh(id: number) {
  const state = current
  if (!state || !ready || composing || id !== generation) return
  if (busy) {
    timer = window.setTimeout(() => void refresh(id), 100)
    return
  }
  let bytes: Uint8Array | undefined
  let file: Library | undefined
  let bib: string | undefined
  let marker = ''
  try {
    marker = markerPath()
    bytes = await snapshot(state)
    if (id !== generation) return
    if (!marker && !chosen) throw new Error('서지를 열고 참고문헌을 넣을 문단에 \\references{문헌.bib}를 추가하세요.')
    try {
      file = await files.bib(marker)
    } catch (error) {
      const help = describe(error)
      throw new Error(help.includes('ENOENT') ? `${marker} 파일을 찾을 수 없습니다. ‘서지 열기’에서 선택하세요.` : help)
    }
    if (id !== generation) return
    bib = utf8(file.bytes, file.name)
    const plan = await compose({ bytes, bib, name: file.name, ...settings() })
    if (id !== generation) return
    numbering = {
      marker, name: file.name, bib, referenceKeys: plan.referenceKeys,
      labels: citationLabels(plan.edits, plan.referenceKeys),
    }
    updateLabels()
    showTip()
    display(plan.bytes, {
      plan,
      select(edit) {
        if (id !== generation) return
        show('split')
        jump(edit, charCount(edit.source))
        if (folded) showTip(edit.source)
      },
    })
    books.show(file, plan.referenceKeys)
    result = { revision: state, plan, bib }
    status(`인용 ${plan.edits.length}곳  ·  참고문헌 ${plan.referenceKeys.length}편`, 'ok')
    notice()
  } catch (error) {
    if (id !== generation) return
    const message = describe(error)
    const empty = message.startsWith('본문에 \\cite{키}가 없습니다.')
    if (empty || !file || !numbering || numbering.name !== file.name || numbering.marker !== marker || numbering.bib !== bib)
      numbering = undefined
    updateLabels()
    status(numbering ? '임시 번호 표시 중' : '원본 표시 중', 'warn')
    showTip()
    notice(empty ? '본문에 커서를 두고 오른쪽 문헌에서 ＋ 인용을 누르세요.'
      : numbering ? message + '  ·  기존 인용은 직전 번호입니다. 오류를 고치면 조판본이 갱신됩니다.' : message)
    try { display(bytes, { labels: numbering?.labels }) } catch (renderError) { notice(describe(renderError)) }
    try { books.show(file, numbering?.referenceKeys) } catch (bibError) { notice(describe(bibError)) }
  } finally {
    if (id === generation) {
      library = file
      get('append').hidden = !!marker || !file
      updateActions()
    }
  }
}

async function saveSource(format?: Format): Promise<CommandResult> {
  const state = await studio.state()
  const target = format ?? state.format
  if (!state.canNativeSave || !target) return 'failed'
  return studio.export(target, state, async (serialized, saved) => {
    // Preserve every stream of an untouched file, including unknown HWP data.
    const bytes = source && sameRevision(source.revision, state) && target === state.format ? source.bytes : serialized
    const name = await files.save({ kind: 'source', format: target, name: state.fileName, bytes })
    if (!name) return 'cancelled'
    current = await saved(name)
    example = false
    source = { revision: current, bytes }
    toast(`원본을 저장했습니다. ${name}`)
    schedule()
    return 'saved'
  })
}

async function saveCompiled(): Promise<CommandResult> {
  const saved = result
  const state = await studio.state()
  if (!saved || !sameRevision(state, saved.revision) || !state.format) return 'cancelled'
  try {
    const latest = await files.bib(saved.plan.marker.path)
    if (utf8(latest.bytes, latest.name) !== saved.bib || result !== saved) {
      schedule()
      toast('서지가 변경됐습니다. 갱신된 미리보기를 확인한 후 저장하세요.')
      return 'cancelled'
    }
  } catch (error) {
    schedule()
    throw error
  }
  const name = await files.save({ kind: 'compiled', format: state.format, name: state.fileName, bytes: saved.plan.bytes })
  if (!name) return 'cancelled'
  toast(`조판본을 저장했습니다. ${name}`)
  return 'completed'
}

async function canReplace(closing = false) {
  const state = await studio.state()
  if (!state.dirty) return true
  const choice = await files.confirm()
  if (choice === 'cancel' || !sameRevision(state, await studio.state())) return false
  if (choice === 'save') return (await saveSource()) === 'saved'
  if (closing) current = await studio.discard(state)
  return true
}

let replacing = false
async function openDraft(demo = false, blank = false): Promise<CommandResult> {
  const draft = blank ? null : await files.open(demo)
  if (!draft && !blank) return 'cancelled'
  if (draft) {
    const check = new HwpDocument(draft.bytes)
    try {
      const format = check.getSourceFormat()
      if (format !== 'hwp' && format !== 'hwpx' || !draft.name.toLowerCase().endsWith('.' + format))
        throw new Error('원고 형식과 확장자를 확인하세요.')
      const info = JSON.parse(check.getDocumentInfo())
      if (info.encrypted || info.hwp3Variant) throw new Error('암호 없는 HWP 5 또는 HWPX 원고를 선택하세요.')
    } finally {
      check.free()
    }
  }
  if (!await canReplace()) return 'cancelled'
  replacing = true
  try {
    if (!draft && !await newManuscript()) return 'cancelled'
    const state = draft ? await studio.load(draft.bytes, draft.name, await studio.state()) : await studio.state()
    await files.activate(draft?.id ?? null)
    resetDocument(state, draft ?? undefined)
    show(draft ? 'preview' : 'edit')
    return 'completed'
  } finally {
    replacing = false
  }
}

async function run(action: () => Promise<CommandResult>): Promise<CommandResult> {
  if (busy || !ready) return 'cancelled'
  busy = true
  updateActions()
  try {
    return await action()
  } catch (error) {
    toast(describe(error))
    return 'failed'
  } finally {
    busy = false
    updateActions()
  }
}

async function start(state: State) {
  try {
    // Equations need not declare their fallback in the document font list.
    await Promise.all([
      window.rhwpStudio.plugins.load('citation'),
      loadWebFonts(['Latin Modern Math'], undefined, { disableExternalWebFonts: true }),
    ])
    ready = true
    current = state
    if (state.dirty) {
      resetDocument(state)
      show('edit')
    } else if (await run(() => openDraft(true)) !== 'completed') {
      resetDocument(state)
      show('edit')
    }
  } catch (error) {
    notice(describe(error))
  }
}

const studio = connect({
  event(name, state) {
    if (name === 'failed') return notice('rhwp 편집기를 시작할 수 없습니다. 앱을 다시 실행하세요.')
    if (name === 'ready') return void start(state)
    if (!ready || replacing) return
    if (current?.documentEpoch !== state.documentEpoch) {
      // New file, recovery or a drop handled by Studio itself. Its local
      // folder is unknown, so detach the previous file and all its watches.
      void files.activate(null)
      resetDocument(state)
      show('edit')
    } else {
      const refresh = !sameRevision(current, state)
      current = state
      if (refresh) schedule(400)
      else updateActions()
    }
  },
  command(command, format) {
    return run(() => command === 'open' ? openDraft() : saveSource(format))
  },
})

files.onBibChange(() => schedule(100))
files.onClose(() => {
  if (!ready) files.close()
  else void run(async () => {
    if (await canReplace(true)) files.close()
    return 'completed'
  })
})

button('open').onclick = () => run(() => openDraft())
button('demo').onclick = () => run(() => openDraft(true))
button('new').onclick = () => run(() => openDraft(false, true))
button('save').onclick = () => run(() => saveSource())
button('output').onclick = () => run(saveCompiled)
button('bib').onclick = () => run(async () => {
  const file = await files.chooseBib()
  if (!file) return 'cancelled'
  chosen = true
  input('search').value = ''
  sidebar(true)
  if (markerPath() && normalizePath(markerPath()).split('/').at(-1)?.normalize() !== file.name.normalize()) {
    toast(`원고에는 ${markerPath()}가 지정되어 있습니다. 다른 서지는 원본에서 경로를 바꾸세요.`)
  }
  schedule()
  return 'completed'
})
button('reload').onclick = () => schedule()
button('toggle').onclick = () => sidebar(!!get('panel').hidden)
compact.onclick = () => {
  folded = !folded
  compact.setAttribute('aria-pressed', String(folded))
  try { localStorage.setItem('citation.foldKeys', String(folded)) } catch { /* Session only. */ }
  updateLabels()
  books.showNumbers(folded)
  showTip()
}
button('append').onclick = () => {
  if (!library) return
  try {
    appendReferences(library.marker)
    schedule()
    toast('원본 끝에 참고문헌 표지를 넣었습니다.')
  } catch (error) { toast(describe(error)) }
}
for (const item of document.querySelectorAll<HTMLButtonElement>('#cit-views button'))
  item.onclick = () => show(item.dataset.view!)
for (const name of ['inline', 'biblio', 'compress', 'font', 'extra']) get(name).onchange = () => schedule()

window.addEventListener('pointerdown', event => {
  if (!settingsBox.contains(event.target as Node)) settingsBox.open = false
}, true)
editorRoot.addEventListener('pointerup', event => {
  if (!folded || event.button || !(event.target as HTMLElement).closest('#scroll-container')) return
  requestAnimationFrame(() => {
    if (ready && !busy && !composing && stage.dataset.view !== 'preview') showTip(navigateLabel())
  })
})
editorRoot.addEventListener('keyup', event => {
  if (folded && ready && !busy && !composing && !event.isComposing &&
      (['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key) ||
        event.ctrlKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)))
    showTip(navigateLabel())
})
window.addEventListener('compositionstart', () => { composing = true }, true)
window.addEventListener('compositionend', () => {
  composing = false
  if (ready && !result) schedule(360)
}, true)

window.addEventListener('keydown', event => {
  const target = event.target as HTMLElement
  if (!event.isComposing && event.ctrlKey && !event.altKey) {
    const key = event.key.toLowerCase()
    const command = key === 'o' ? 'open' : key === 's' ? event.shiftKey ? 'output' : 'save' : ''
    if (command) {
      event.preventDefault()
      event.stopImmediatePropagation()
      button(command).click()
      return
    }
  }
  if (target.closest?.('.cit-grip')) return
  if (event.key === 'Escape' && !event.isComposing) settingsBox.open = false
  if (stage.dataset.view === 'preview' || target.closest?.('.cit')) {
    // Studio also handles keys at document level. Keep preview keystrokes
    // and text entered into our search field out of the manuscript.
    if (target === input('search') || target.closest?.('#cit-books')) return
    event.stopImmediatePropagation()
    return
  }
  if (folded && ready && !busy && !composing && !event.isComposing && !event.ctrlKey && !event.altKey &&
      !event.metaKey && !target.closest?.('input,select,[role=dialog]')) {
    const direction = event.key === 'ArrowLeft' || event.key === 'Backspace' ? -1
      : event.key === 'ArrowRight' || event.key === 'Delete' ? 1 : 0
    if (!direction) return
    const remove = event.key === 'Backspace' || event.key === 'Delete'
    const source = navigateLabel(direction, event.shiftKey, remove)
    if (source && !remove) {
      event.preventDefault()
      event.stopImmediatePropagation()
      showTip(event.shiftKey ? source : undefined)
    }
  }
}, true)
get('panel').addEventListener('keydown', e => e.stopPropagation())
updateActions()
