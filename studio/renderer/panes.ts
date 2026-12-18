import { get } from './ui.ts'

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

export function setupPanes() {
  const stage = get('stage')
  const split = get('splitter')
  const library = get('library-splitter')
  const panel = get('panel')
  const preference = (key: string) => {
    try {
      const value = Number(localStorage.getItem(key))
      if (Number.isFinite(value) && value > 0) return value
    } catch { /* Storage can be disabled by the host. */ }
  }
  const ratioKey = 'citation.editorRatio'
  const widthKey = 'citation.libraryWidth'
  let ratio = preference(ratioKey)
  let width = preference(widthKey)
  let available = 0

  // The user's preferred ratio survives hiding the library or temporarily
  // making the window too narrow for the requested sizes.
  function layout() {
    const sideBySide = stage.dataset.view === 'split'
    const total = stage.clientWidth
    if (!total) return
    const space = total - split.offsetWidth - library.offsetWidth
    const normal = sideBySide && total <= 1150 ? 250 : clamp(total * .23, 272, 354)
    const side = size(library, width ?? normal, 214, space - (sideBySide ? 570 : 350))
    available = space - (panel.hidden ? 0 : side)
    const editor = size(split, available * (ratio ?? 1.12 / 2.12), 320, available - 250)
    stage.style.setProperty('--library-width', side + 'px')
    stage.style.setProperty('--editor-width', editor + 'px')
  }
  function size(grip: HTMLElement, value: number, min: number, max: number) {
    const pixels = Math.round(clamp(value, min, max))
    grip.setAttribute('aria-valuemin', String(min))
    grip.setAttribute('aria-valuemax', String(Math.max(min, max)))
    grip.setAttribute('aria-valuenow', String(pixels))
    grip.setAttribute('aria-valuetext', pixels + '픽셀')
    return pixels
  }
  for (const grip of [split, library]) {
    const isLibrary = grip === library
    const key = isLibrary ? widthKey : ratioKey
    const current = () => Number(grip.getAttribute('aria-valuenow'))
    function change(px?: number) {
      if (px !== undefined) px = clamp(px, Number(grip.getAttribute('aria-valuemin')), Number(grip.getAttribute('aria-valuemax')))
      if (isLibrary) width = px
      else ratio = px === undefined ? undefined : px / available
      layout()
    }
    function save() {
      const value = isLibrary ? width : ratio
      try {
        if (value === undefined) localStorage.removeItem(key)
        else localStorage.setItem(key, String(value))
      } catch { /* Keep the in-memory preference. */ }
    }
    const direction = isLibrary ? -1 : 1
    let drag: { id: number, x: number, start: number } | undefined
    grip.onpointerdown = event => {
      if (event.button || drag) return
      event.preventDefault()
      grip.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, start: current() }
      grip.classList.add('dragging')
    }
    grip.onpointermove = event => {
      if (drag?.id === event.pointerId) change(drag.start + (event.clientX - drag.x) * direction)
    }
    grip.onlostpointercapture = () => {
      drag = undefined
      grip.classList.remove('dragging')
      save()
    }
    grip.ondblclick = () => { change(); save() }
    grip.onkeydown = event => {
      event.stopPropagation()
      const step = (event.shiftKey ? 48 : 12) * direction
      if (event.key === 'ArrowLeft') change(current() - step)
      else if (event.key === 'ArrowRight') change(current() + step)
      else if (event.key === 'Home') change(-Infinity)
      else if (event.key === 'End') change(Infinity)
      else if (event.key === 'Enter') change()
      else return
      event.preventDefault()
      save()
    }
  }
  new ResizeObserver(layout).observe(stage)
  return layout
}
