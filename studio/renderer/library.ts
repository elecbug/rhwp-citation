import { load, search } from '../../desktop/picker.ts'
import { utf8 } from '../../src/compiler.ts'
import { usesNumbering } from '../../src/styles.ts'
import type { Library } from '../bridge.ts'
import { get, input, settings } from './ui.ts'

export function libraryPanel(insert: (key: string) => void) {
  const filter = input('search')
  let rows: ReturnType<typeof load> = []
  let order: string[] = []
  let entries: HTMLElement[] = []
  let editNumbers = false
  function list() {
    const books = get('books')
    books.replaceChildren()
    const indexed = new Map(order.map((id, index) => [id, index + 1]))
    const matches = rows.length ? search(filter.value) : []
    if (!filter.value) matches.sort((a, b) => (indexed.get(rows[a].key) ?? Infinity) - (indexed.get(rows[b].key) ?? Infinity))
    const numbered = editNumbers || usesNumbering(settings().styles)
    get('count').textContent = filter.value ? `검색 결과 ${matches.length}편` : `인용한 문헌 ${order.length}편  ·  전체 ${rows.length}편`
    entries = []
    for (const index of matches) {
      const { key, title, details } = rows[index]
      const n = indexed.get(key)
      const item = document.createElement('article')
      item.className = 'cit-book'
      const header = document.createElement('header')
      if (n) {
        const badge = document.createElement('span')
        badge.className = 'num'
        badge.dataset.number = `[${n}]`
        badge.textContent = numbered ? badge.dataset.number : '인용'
        header.append(badge)
      }
      const id = document.createElement('b')
      id.textContent = key
      const add = document.createElement('button')
      add.textContent = '＋ 인용'
      add.title = `편집 커서에 \\cite{${key}} 넣기`
      add.onclick = () => insert(key)
      header.append(id, add)
      const text = document.createElement('p')
      text.textContent = title
      const authors = document.createElement('small')
      authors.textContent = details
      item.append(header, text, authors)
      books.append(item)
      entries.push(add)
    }
    if (!matches.length) {
      const empty = document.createElement('p')
      empty.className = 'empty'
      empty.textContent = rows.length ? '검색 결과가 없습니다.' : '원고에 지정한 .bib 파일을 열면 문헌이 표시됩니다.'
      books.append(empty)
    }
  }
  filter.oninput = list
  get('panel').addEventListener('keydown', event => {
    if (event.isComposing) return
    const idx = entries.indexOf(document.activeElement as HTMLElement)
    if (idx < 0 && event.target !== filter) return
    if (event.key === 'Enter' && event.target === filter) entries[0]?.click()
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = idx + (event.key === 'ArrowDown' ? 1 : -1)
      if (next < 0) filter.focus()
      else entries[next]?.focus()
    }
  })
  return {
    showNumbers(enabled: boolean) {
      if (editNumbers === enabled) return
      editNumbers = enabled
      const numbered = enabled || usesNumbering(settings().styles)
      for (const badge of get('books').querySelectorAll<HTMLElement>('.num'))
        badge.textContent = numbered ? badge.dataset.number! : '인용'
    },
    show(file?: Library, referenceKeys: string[] = []) {
      rows = []
      order = referenceKeys
      get('file').textContent = file?.name ?? '서지 없음'
      try {
        if (file) rows = load(utf8(file.bytes, file.name))
      } finally {
        list()
      }
    },
  }
}
