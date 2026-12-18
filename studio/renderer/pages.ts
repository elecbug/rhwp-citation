import { HwpDocument } from '@rhwp/core'
import { withCanvasFontResolution } from '@/core/wasm-bridge'
import { charCount } from '../../src/markers.ts'
import type { Plan } from './composition.ts'
import { get, button, describe, notice } from './ui.ts'

// Extensions provided by the pinned Studio engine.
declare module '@rhwp/core' {
  interface HwpDocument {
    renderPageToCanvasWithImages(page: number, canvas: HTMLCanvasElement, scale: number): HTMLImageElement[]
    setCitationLabels(labels: string): boolean
  }
}

type Size = { width: number, height: number }
type Rect = Size & { x: number, y: number, pageIndex: number }

const viewport = get('pages')
let documentView: HwpDocument | undefined
let zoom = 0
let current = 0
let sizes: Size[] = []
let sheets: HTMLElement[] = []
let scale = 1

function paint(index: number, retry = true) {
  const sheet = sheets[index]
  if (!sheet || !documentView) return
  const canvas = sheet.querySelector('canvas')!
  try {
    const density = Math.min(3, Math.max(1.4, scale * devicePixelRatio))
    const doc = documentView
    const images = withCanvasFontResolution(null, () => doc.renderPageToCanvasWithImages(index, canvas, density))
    if (retry && images.length) {
      void Promise.allSettled([...new Set(images)].map(image => image.decode())).then(results => {
        // The document may have been closed or the page scrolled out of view.
        if (documentView === doc && sheets[index] === sheet && canvas.width &&
            results.some(result => result.status === 'fulfilled')) paint(index, false)
      })
    }
  } catch (error) {
    notice(`${index + 1}쪽을 그리지 못했습니다. ${describe(error)}`)
  }
}

// A long thesis can have hundreds of pages. Keep only nearby canvases alive.
const visible = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    const index = Number((target as HTMLElement).dataset.page)
    if (target !== sheets[index]) continue
    if (isIntersecting) paint(index)
    else target.querySelector('canvas')!.width = 0
  }
}, { root: viewport, rootMargin: '500px 0px' })

function showPage() {
  const center = viewport.getBoundingClientRect().top + viewport.clientHeight * 0.45
  while (current > 0 && sheets[current].getBoundingClientRect().top > center) current--
  while (current + 1 < sheets.length && sheets[current + 1].getBoundingClientRect().top < center) current++
  get('page').textContent = sheets.length ? `${current + 1} / ${sheets.length}쪽` : '–'
  button('prev').disabled = current === 0
  button('next').disabled = current >= sheets.length - 1
}

function layout() {
  if (!sheets.length || !viewport.clientWidth) return
  const widest = Math.max(...sizes.map(size => size.width))
  const next = zoom || Math.min(1.25, (viewport.clientWidth - 50) / widest)
  const ratio = viewport.scrollTop / Math.max(1, viewport.scrollHeight)
  for (const [i, sheet] of sheets.entries()) {
    sheet.style.width = sizes[i].width * next + 'px'
    sheet.style.height = sizes[i].height * next + 'px'
  }
  if (next !== scale) {
    scale = next
    for (const [i, sheet] of sheets.entries()) if (sheet.querySelector('canvas')!.width > 0) paint(i)
  }
  viewport.scrollTop = ratio * viewport.scrollHeight
  get('zoom').textContent = Math.round(scale * 100) + '%'
  button('in').disabled = scale >= 3
  button('out').disabled = scale <= .35
  showPage()
}

type Preview = { plan: Plan, select: (edit: Plan['edits'][number]) => void } | { labels?: Map<string, string> }

export function display(bytes?: Uint8Array, view: Preview = {}) {
  const top = viewport.scrollTop
  visible.disconnect()
  viewport.replaceChildren()
  documentView?.free()
  documentView = undefined
  current = 0
  sheets = []
  sizes = []
  if (!bytes) return showPage()
  const doc = documentView = withCanvasFontResolution(null, () => new HwpDocument(bytes))
  // A draft with an incomplete citation has no compiled ranges or output.
  // Apply only verified labels to the latest source, without old links.
  if ('labels' in view && view.labels?.size) {
    const json = JSON.stringify(Object.fromEntries(view.labels))
    withCanvasFontResolution(null, () => doc.setCitationLabels(json))
  }
  for (let page = 0; page < doc.pageCount(); page++) {
    sizes.push(JSON.parse(doc.getPageInfo(page)))
    const sheet = document.createElement('figure')
    sheet.dataset.page = String(page)
    const canvas = document.createElement('canvas')
    canvas.width = 0
    canvas.setAttribute('aria-label', `${page + 1}쪽`)
    sheet.append(canvas)
    sheets.push(sheet)
    viewport.append(sheet)
    visible.observe(sheet)
  }
  if ('plan' in view) {
    const { plan, select } = view
    for (const { edit, paragraph, start, end } of compiledRanges(plan)) {
      const rects: Rect[] = JSON.parse(doc.getSelectionRects(edit.section, paragraph, start, paragraph, end))
      for (const rect of rects) {
        const { x, y, width, height, pageIndex } = rect
        const page = sizes[pageIndex]
        if (!page || width <= 0 || height <= 0) continue
        const link = document.createElement('button')
        Object.assign(link.style, {
          left: x / page.width * 100 + '%', top: y / page.height * 100 + '%',
          width: width / page.width * 100 + '%', height: height / page.height * 100 + '%',
        })
        link.title = edit.source + ' · 원본에서 보기'
        link.setAttribute('aria-label', edit.replacement + ' ' + edit.source)
        link.onclick = () => select(edit)
        sheets[pageIndex].append(link)
      }
    }
  }
  layout()
  viewport.scrollTop = top
  showPage()
}

// Coordinates in the exported file shift both within paragraphs and after
// the references list. The editor always receives the original source range.
function* compiledRanges(plan: Plan) {
  let delta = 0
  for (const [i, edit] of plan.edits.entries()) {
    const prev = plan.edits[i - 1]
    if (prev?.section !== edit.section || prev.paragraph !== edit.paragraph) delta = 0
    const after = edit.section === plan.marker.section && edit.paragraph > plan.marker.paragraph
    const paragraph = edit.paragraph + (after ? plan.referenceKeys.length - 1 : 0)
    const start = edit.offset + delta
    const end = start + charCount(edit.replacement)
    delta += charCount(edit.replacement) - charCount(edit.source)
    yield { edit, paragraph, start, end }
  }
}

button('prev').onclick = () => sheets[current - 1]?.scrollIntoView({ block: 'start' })
button('next').onclick = () => sheets[current + 1]?.scrollIntoView({ block: 'start' })
button('in').onclick = () => { zoom = Math.min(3, scale + .15); layout() }
button('out').onclick = () => { zoom = Math.max(.35, scale - .15); layout() }
button('zoom').onclick = () => { zoom = 0; layout() }
viewport.addEventListener('scroll', showPage, { passive: true })
new ResizeObserver(layout).observe(viewport)
