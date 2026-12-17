import type { HwpDocument } from '@rhwp/core'
import { complete } from '../../desktop/picker.ts'
import { citeCommand, charCount, referencePath, type Position } from '../../src/markers.ts'
type Caret = { sectionIndex: number, parentParaIndex: number, charOffset: number, cellPath: unknown[], field?: object }

// Subset of Studio's plugin API v1. Never keep a borrowed WASM handle outside
// read() / transaction(). All changes go through Studio's own undo history.
type Host = {
  createBlankDocument(): Promise<boolean>
  transaction(label: string, edit: (tx: { doc(): HwpDocument }) => void): void
  read<T>(read: (document: HwpDocument) => T): T
  getCaret(): Caret | null
  getSelectionText(): { start: Caret, end: Caret, text: string, truncated: boolean } | null
  selectTextRange(range: { section: number, paragraph: number, charOffset: number, length: number }): boolean
}
declare global {
  interface Window {
    rhwpStudio: { plugins: { load(id: string): Promise<unknown> }, automation: { execute(id: string): unknown } }
  }
}
let editor: Host
export const citationPlugin = {
  id: 'citation', apiVersion: 1,
  activate(host: Host) {
    editor = host
    return {}
  },
}

export function newManuscript() {
  return editor.createBlankDocument()
}

export function markerPath() {
  return editor.read(doc => {
    for (let s = 0; s < doc.getSectionCount(); s++) {
      for (let p = 0; p < doc.getParagraphCount(s); p++) {
        const path = referencePath(doc.getTextRange(s, p, 0, doc.getParagraphLength(s, p)))
        if (path) return path
      }
    }
    return ''
  })
}

export function jump({ section, paragraph, offset }: Position, length = 0) {
  editor.selectTextRange({ section, paragraph, charOffset: offset, length })
}

export function insertCitation(key: string) {
  const caret = editor.getCaret()
  if (!caret || caret.cellPath.length || caret.field)
    throw new Error('일반 본문에 커서를 놓으세요.')
  const { sectionIndex: section, parentParaIndex: paragraph } = caret
  let offset = caret.charOffset
  const text = editor.read(doc => doc.getTextRange(section, paragraph, 0, doc.getParagraphLength(section, paragraph)))
  if (referencePath(text)) throw new Error('참고문헌 표지 밖의 본문에 커서를 놓으세요.')
  const chars = Array.from(text)
  const selected = editor.getSelectionText()
  if (selected) {
    const { start, end } = selected
    // A clicked preview link selects the entire command. Replace only its
    // single key, retaining the locator, prefix character and surrounding text.
    if (selected.truncated || !/^[\\₩￦]cite(?:\[[^\[\]\r\n]*\])?\{[^,{}\r\n]*\}$/u.test(selected.text) ||
        [start, end].some(c => c.sectionIndex !== section || c.parentParaIndex !== paragraph || c.cellPath.length) ||
        chars.slice(start.charOffset, end.charOffset).join('') !== selected.text)
      throw new Error('바꾸려는 인용 키 안에 커서를 놓거나 선택 영역을 해제하세요.')
    offset = end.charOffset - 1
  }
  const { inside, prefix, suffix } = complete(chars.slice(0, offset).join(''), chars.slice(offset).join(''))
  if (selected && !inside) throw new Error('인용 명령 안에 커서를 놓으세요.')
  const command = citeCommand([key])
  const insert = inside ? key : command
  const start = offset - charCount(prefix)
  const remove = charCount(prefix + suffix)
  if (remove && prefix + suffix === insert) return
  editor.transaction('cite', tx => {
    const doc = tx.doc()
    if (remove) {
      const controls: number[] = JSON.parse(doc.getControlTextPositions(section, paragraph))
      if (controls.some(at => at > start && at < start + remove) ||
          JSON.parse(doc.getFieldInfoAt(section, paragraph, start)).inField ||
          JSON.parse(doc.getFieldInfoAt(section, paragraph, start + remove - 1)).inField)
        throw new Error('인용 키가 필드 또는 문서 개체와 겹칩니다.')
    }
    if (remove) doc.replaceText(section, paragraph, start, remove, insert)
    else doc.insertText(section, paragraph, start, insert)
  })
  jump({ section, paragraph, offset: start + charCount(insert) })
}

export function appendReferences(path: string) {
  if (!/^[^{}\r\n]+\.bib$/i.test(path) || markerPath())
    throw new Error('서지 경로와 기존 참고문헌 표지를 확인하세요.')
  editor.transaction('references', tx => {
    const doc = tx.doc()
    const section = doc.getSectionCount() - 1
    const paragraph = doc.getParagraphCount(section)
    doc.insertParagraph(section, paragraph)
    doc.insertText(section, paragraph, 0, `\\references{${path}}`)
  })
}
