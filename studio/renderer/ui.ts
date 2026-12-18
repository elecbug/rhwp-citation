import layout from './layout.html?raw'
import './style.css'
import { styleNames, styles, parseStyle } from '../../src/styles.ts'

declare const __APP_VERSION__: string
declare const __ENGINE_ID__: string

const icons = {
  folder: 'M2 18V5h7l2 3h11v11H2zM2 11h20',
  page: 'M5 3h10l4 4v14H5zM9 12h6m-6 4h6M14 3v5h5',
  split: 'M3 4h18v16H3zM12 4v16',
  pencil: 'm4 16-1 5 5-1L21 7l-4-4zM14 6l4 4',
  books: 'M3 4h4v16H3zM10 4h3v16h-3zM15 5l4-1 3 15-4 1z',
  save: 'M3 4h14l4 4v12H3zM7 4v6h9V4M7 20v-6h10v6',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
  refresh: 'M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-15-3m-1 5a8 8 0 0 0 15 3',
  search: 'M15 15l6 6M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
}
document.body.insertAdjacentHTML('afterbegin', layout)
for (const el of document.querySelectorAll<HTMLElement>('.cit [data-icon]')) {
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[el.dataset.icon as keyof typeof icons]}"/></svg>`
}
export const get = (id: string) => document.getElementById('cit-' + id)!
export const button = (id: string) => get(id) as HTMLButtonElement
export const input = (id: string) => get(id) as HTMLInputElement
const select = (id: string) => get(id) as HTMLSelectElement
export const editorRoot = document.getElementById('studio-root')!
get('engine').textContent = 'rhwp ' + __ENGINE_ID__
get('engine').title = 'rhwp ' + __APP_VERSION__
get('stage').prepend(editorRoot)
for (const style of styleNames) {
  const { label, example } = styles[style]
  select('inline').add(new Option(label + '  ' + example, style))
  select('biblio').add(new Option(label, style))
}

export function settings() {
  const citation = parseStyle(select('inline').value)
  const bibliography = parseStyle(select('biblio').value || citation)
  const compress = select('compress')
  compress.disabled = styles[citation].kind !== 'number'
  const options = {
    compressCitations: compress.disabled || compress.value === 'auto' ? undefined : compress.value === 'yes',
    fonting: input('font').checked,
    strictCsl: !input('extra').checked,
  }
  return { styles: { citation, bibliography }, options }
}

export function notice(message = '') {
  get('note').textContent = message
  get('note').hidden = !message
}

let timer: number
export function toast(text: string) {
  const label = get('toast')
  label.textContent = text
  label.hidden = false
  window.clearTimeout(timer)
  timer = window.setTimeout(() => { label.hidden = true }, 3500)
}

export function describe(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method .*?: Error: /, '')
}

export function status(message: string, state: 'pending' | 'ok' | 'warn') {
  get('state').textContent = message
  get('state').dataset.status = state
}
