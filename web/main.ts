import init, { HwpDocument } from '@rhwp/core'
import wasm from '@rhwp/core/rhwp_bg.wasm?url'
import exampleDraft from '../examples/paper.hwp?url'
import exampleBib from '../examples/refs/paper.bib?url'
import academicDraft from '../examples/academic.hwp?url'
import academicBib from '../examples/refs/academic.bib?url'
import { displayTitle, parseBib } from '../src/bibliography.ts'
import { parseStyle, styleNames, styles, usesNumbering, type StylePair } from '../src/styles.ts'
import { compileText, outputName, utf8 } from '../src/compiler.ts'
import { compileHwp } from '../src/hwp.ts'
import { citeCommand, normalizePath } from '../src/markers.ts'

const byId = (id: string) => document.getElementById(id)!
const input = (id: string) => byId(id) as HTMLInputElement
const preview = byId('preview')
const citationStyle = byId('citationStyle') as HTMLSelectElement
const bibliographyStyle = byId('bibliographyStyle') as HTMLSelectElement
const fonting = input('fonting')
const fontingHint = byId('fontingHint')
const compression = byId('compression') as HTMLSelectElement
const supplement = input('supplement')
for (const name of styleNames) {
  const { label, example } = styles[name]
  citationStyle.add(new Option(`${label}  ${example}`, name))
  bibliographyStyle.add(new Option(label, name))
}

function selectedStyles(): StylePair {
  const citation = parseStyle(citationStyle.value)
  const bibliography = parseStyle(bibliographyStyle.value || citation)
  const pair = { citation, bibliography }
  byId('orderHint').textContent = usesNumbering(pair)
    ? '처음 인용한 순서대로 목록에 번호를 붙입니다.'
    : `${styles[bibliography].label}의 정렬 규칙으로 목록을 만듭니다.`
  return pair
}

const save = byId('save') as HTMLButtonElement
const search = input('search')
const notice = byId('notice')
const examples = { 'paper.hwp': exampleDraft, 'paper.bib': exampleBib,
  'academic.hwp': academicDraft, 'academic.bib': academicBib }
for (const [name, url] of Object.entries(examples)) {
  document.querySelector<HTMLAnchorElement>(`.links a[download="${name}"]`)!.href = url
}

const context = document.createElement('canvas').getContext('2d')!
Object.assign(globalThis, {
  measureTextWidth(font: string, text: string) {
    context.font = font
    return context.measureText(text).width
  },
})
const ready = init({ module_or_path: wasm })

type LocalFile = { name: string, bytes: Uint8Array }
type View = 'source' | 'compiled' | 'both' | 'text'
let draft: LocalFile | undefined
let bib: LocalFile | undefined
let isDemo = false
let view: View = 'compiled'
let page = 0
let generation = 0
let library: ReturnType<typeof parseBib> = new Map()
let compiled: ReturnType<typeof compileText | typeof compileHwp> | undefined
const urls: string[] = []

function message(text: string) {
  notice.textContent = text
  notice.hidden = !text
}

let timeout: number
function toast(text: string) {
  const el = byId('toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(timeout)
  timeout = window.setTimeout(() => { el.hidden = true }, 2200)
}

function listBooks() {
  const entries = byId('entries')
  entries.replaceChildren()
  byId('count').textContent = String(library.size)
  const query = search.value.trim().toLowerCase()
  for (const [key, book] of library) {
    const author = book.author?.map(a => a.literal ?? a.family).join(', ')
    const year = book.issued?.['date-parts']?.[0]?.[0]
    const info = [author, year].filter(Boolean).join(' · ')
    const title = displayTitle(book)
    if (![title, key, info].join(' ').toLowerCase().includes(query)) continue
    const btn = document.createElement('button')
    const label = document.createElement('b')
    const detail = document.createElement('small')
    label.textContent = key
    detail.textContent = info
    btn.append(label, title ?? '제목 없음', detail)
    const command = citeCommand([key])
    btn.title = command
    btn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(command)
        toast(`복사했습니다  ${command}`)
      } catch {
        window.prompt('아래 명령을 복사하세요.', command)
      }
    }
    entries.append(btn)
  }
  if (!entries.children.length) {
    const empty = document.createElement('p')
    empty.textContent = library.size ? '검색 결과가 없습니다.' : '.bib을 선택하면 문헌 목록이 표시됩니다.'
    entries.append(empty)
  }
}

function render() {
  try {
    renderPages()
  } catch (error) {
    if (notice.hidden) message(`미리보기를 열 수 없습니다. ${error}`)
  }
}

function renderPages() {
  preview.replaceChildren()
  preview.scrollTop = 0
  urls.splice(0).forEach(url => URL.revokeObjectURL(url))
  byId('pages').hidden = true
  byId('filename').textContent = ''
  if (!draft) return
  const name = outputName(draft.name)
  byId('filename').textContent = !compiled || view === 'source' ? draft.name : name
  const sources = !compiled || view === 'source' ? [draft] :
    view === 'both' ? [draft, compiled] : [compiled]
  let count = 0
  for (const source of sources) {
    const frame = document.createElement('figure')
    if (sources.length > 1) {
      const caption = document.createElement('figcaption')
      caption.textContent = source === draft ? '기본 초고' : '중간본'
      frame.append(caption)
    }
    if ((view === 'text' && compiled) || /\.txt$/i.test(draft.name)) {
      const pre = document.createElement('pre')
      pre.textContent = source === draft ? utf8(source.bytes, draft.name) : compiled!.output.map(s => s.join('\n')).join('\n\n')
      frame.append(pre)
    } else {
      const doc = new HwpDocument(source.bytes)
      try {
        count = Math.max(count, doc.pageCount())
        if (page < doc.pageCount()) {
          // Chromium can rasterize rhwp's angled oblique text as upright in
          // SVG images. Use the browser's italic face for those preview glyphs.
          const svg = doc.renderPageSvg(page).replace(
            /(<text\b[^>]*?) font-style="oblique [\d.]+deg"/g, '$1 font-style="italic"')
          const img = new Image()
          const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
          urls.push(url)
          img.src = url
          img.alt = `${source === draft ? '기본 초고' : '중간본'} ${page + 1}쪽`
          frame.append(img)
        } else {
          frame.append('해당 쪽이 없습니다.')
        }
      } finally {
        doc.free()
      }
    }
    preview.append(frame)
  }
  byId('pages').hidden = count === 0
  byId('page').textContent = `${page + 1} / ${count}`
  ;(byId('prev') as HTMLButtonElement).disabled = page === 0
  ;(byId('next') as HTMLButtonElement).disabled = page + 1 >= count
}

function refresh() {
  const style = selectedStyles()
  fonting.disabled = !!draft && /\.txt$/i.test(draft.name)
  fontingHint.textContent = fonting.disabled ? 'TXT는 서식 없음' : 'HWP·HWPX'
  compression.disabled = styles[style.citation].kind !== 'number'
  const options = {
    fonting: fonting.checked && !fonting.disabled,
    compressCitations: compression.disabled || compression.value === 'auto' ? undefined : compression.value === 'on',
    strictCsl: !supplement.checked,
  }
  page = 0
  save.disabled = true
  compiled = undefined
  library.clear()
  message('')
  byId('draftName').textContent = draft?.name ?? '초고 선택'
  byId('bibName').textContent = bib?.name ?? '.bib 선택'
  const status = byId('status')
  status.textContent = '파일 선택 대기'
  try {
    const bibliography = bib && utf8(bib.bytes, bib.name)
    if (!draft || !bib) {
      if (bib) library = parseBib(bibliography!)
      message(draft ? '초고가 지정한 .bib을 선택하세요.' : 'HWP·HWPX·TXT 원고를 선택하세요.')
    } else {
      const readBib = (path: string) => {
        const leaf = normalizePath(path).split('/').at(-1)!.normalize('NFC')
        if (leaf !== bib!.name.normalize('NFC')) throw new Error(`원고에서 지정한 ${path} 파일을 선택하세요.`)
        return bibliography!
      }
      const plan = /\.txt$/i.test(draft.name)
        ? compileText(utf8(draft.bytes, draft.name), readBib, style, options)
        : compileHwp(draft.bytes, readBib, style, options)
      if ('format' in plan && !draft.name.toLowerCase().endsWith('.' + plan.format)) {
        throw new Error('파일 형식과 확장자가 다릅니다.')
      }
      compiled = plan
      if (options.fonting) fontingHint.textContent = `${plan.fontRuns.length}구간 적용`
      library = plan.library
      status.textContent = `${isDemo ? '예제 · ' : ''}인용 ${plan.edits.length}곳 · 참고문헌 ${plan.references.length}편`
      save.disabled = false
    }
  } catch (error) {
    status.textContent = '원고 확인 필요'
    message(error instanceof Error ? error.message : String(error))
    // Keep the citation picker available even for a draft with missing keys.
    if (bib && draft) {
      try {
        library = parseBib(utf8(bib.bytes, bib.name))
      } catch { /* The error above remains visible. */ }
    }
  }
  listBooks()
  render()
}

async function open(files: File[], demo = false) {
  const id = ++generation
  save.disabled = true
  try {
    const loaded = await Promise.all(files.map(async file => ({
      name: file.name, bytes: new Uint8Array(await file.arrayBuffer()),
    })))
    await ready
    if (id !== generation) return
    const papers = loaded.filter(f => /\.(hwpx?|txt)$/i.test(f.name))
    const bibs = loaded.filter(f => /\.bib$/i.test(f.name))
    if (papers.length > 1 || bibs.length > 1 || papers.length + bibs.length !== files.length) {
      throw new Error('초고 한 개와 .bib 한 개를 선택하세요.')
    }
    draft = papers[0] ?? (isDemo ? undefined : draft)
    bib = bibs[0] ?? (isDemo ? undefined : bib)
    isDemo = demo
    search.value = ''
    refresh()
  } catch (error) {
    if (id === generation) message(error instanceof Error ? error.message : String(error))
  }
}

async function loadDemo(academic = false) {
  const id = ++generation
  try {
    const name = academic ? 'academic' : 'paper'
    const files = await Promise.all((['hwp', 'bib'] as const).map(async ext => {
      const filename = `${name}.${ext}` as const
      const response = await fetch(examples[filename])
      if (!response.ok) throw new Error('예제 파일을 열 수 없습니다.')
      return new File([await response.blob()], filename)
    }))
    if (id !== generation) return
    citationStyle.value = academic ? 'ieee' : 'numeric'
    bibliographyStyle.value = ''
    compression.value = academic ? 'on' : 'auto'
    fonting.checked = academic
    supplement.checked = true
    await open(files, true)
  } catch (error) {
    if (id === generation) message(String(error))
  }
}

for (const id of ['draft', 'bib']) {
  const picker = input(id + 'Input')
  byId(id).onclick = () => picker.click()
  picker.onchange = () => {
    if (picker.files?.length) void open([...picker.files])
    picker.value = ''
  }
}
document.ondragover = event => event.preventDefault()
document.ondrop = event => {
  event.preventDefault()
  if (event.dataTransfer?.files.length) void open([...event.dataTransfer.files])
}
for (const control of [citationStyle, bibliographyStyle, fonting, compression, supplement]) control.onchange = refresh
for (const button of document.querySelectorAll<HTMLButtonElement>('#views button')) {
  button.onclick = () => {
    for (const other of button.parentElement!.children) other.setAttribute('aria-pressed', String(other === button))
    view = button.dataset.view as View
    page = 0
    render()
  }
}
byId('demo').onclick = () => loadDemo()
byId('academicDemo').onclick = () => loadDemo(true)
byId('help').onclick = () => document.querySelector('dialog')!.showModal()
byId('prev').onclick = () => { page--; render() }
byId('next').onclick = () => { page++; render() }
search.oninput = listBooks
save.onclick = () => {
  if (!compiled || !draft) return
  const link = document.createElement('a')
  link.download = outputName(draft.name)
  link.href = URL.createObjectURL(new Blob([new Uint8Array(compiled.bytes)]))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
void loadDemo()
