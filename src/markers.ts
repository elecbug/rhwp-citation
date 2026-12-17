export type Position = {
  section: number
  paragraph: number
  offset: number
}

export type Citation = Position & {
  source: string
  keys: string[]
  page?: string
}

export type References = Position & { path: string, source: string }
export const charCount = (text: string) => Array.from(text).length

export function positionLabel({ section, paragraph, offset }: Position) {
  return `${section + 1}구역 ${paragraph + 1}문단 ${offset + 1}번째 글자`
}

export function validKey(key: string) {
  return /^[^,{}\\\s\p{Cc}]+$/u.test(key)
}

export function citeCommand(keys: string[], locator = '') {
  const ids = keys.map(key => key.normalize('NFC'))
  if (!ids.length || !ids.every(validKey)) throw new Error('올바른 문헌 키를 선택하세요.')
  if (new Set(ids).size !== ids.length) throw new Error('같은 문헌을 두 번 선택할 수 없습니다.')
  const page = normalizePage(locator)
  if (page && !validPage(page, ids.length)) throw new Error(pageHelp)
  return `\\cite${page ? `[${page.replace('–', '-')}]` : ''}{${ids.join(',')}}`
}

const pageHelp = '쪽 번호는 문헌 하나에만 \\cite[42-43]{키}처럼 지정하세요.'
const normalizePage = (value: string) => value.trim().replace(/\s*(?:--?|–)\s*/gu, '–')
const validPage = (page: string, length: number) => length === 1 && /^\d+(?:–\d+)?$/u.test(page)

// Korean keyboards and documents can contain a real won sign instead of U+005C.
// A doubled prefix quotes a command literally in the manuscript.
const commands = /(?<![\\₩￦])[\\₩￦](cite|references)(?![a-zA-Z])/gu
const citation = /^[\\₩￦]cite(?:\[([^\[\]\r\n]*)\])?\{([^{}\r\n]*)\}/u
const references = /^[\\₩￦]references\{([^{}\r\n]+)\}$/u

export const hasCommand = (text: string) => text.search(commands) >= 0
export const normalizePath = (path: string) => path.replace(/[\\₩￦]/gu, '/')

export function referencePath(text: string) {
  const path = references.exec(text.trim())?.[1].trim()
  return path && /\.bib$/i.test(path) ? path : undefined
}

export function scan(body: string[][]) {
  const citations: Citation[] = []
  const errors: string[] = []
  let marker: References | undefined
  for (const [section, paragraphs] of body.entries()) {
    for (const [paragraph, text] of paragraphs.entries()) {
      // A Windows path may itself contain "\cite" or "\references".
      const path = referencePath(text)
      if (path) {
        const pos = { section, paragraph, offset: 0 }
        if (marker) errors.push(`${positionLabel(pos)} — 참고문헌 표지가 두 개 이상입니다.`)
        else marker = { ...pos, path, source: text }
        continue
      }
      for (const match of text.matchAll(commands)) {
        // JS indexes UTF-16 code units. rhwp indexes Rust chars.
        const offset = charCount(text.slice(0, match.index))
        const pos = { section, paragraph, offset }
        const label = positionLabel(pos)
        if (match[1] === 'references') {
          errors.push(`${label} — \\references{경로/문헌.bib}를 한 문단에 단독으로 두세요.`)
          continue
        }

        const parsed = citation.exec(text.slice(match.index))
        if (!parsed) {
          errors.push(`${label} — \\cite{키} 또는 \\cite[42]{키} 문법을 확인하세요.`)
          continue
        }
        const [source, locator, group] = parsed
        const keys = group.split(',').map(key => key.trim().normalize('NFC'))
        const page = locator === undefined ? undefined : normalizePage(locator)
        if (keys.some(key => !key || key.includes('\\'))) {
          errors.push(`${label} — 빈 키나 잘못된 문헌 이름입니다. ${source}`)
        } else if (new Set(keys).size !== keys.length) {
          errors.push(`${label} — 같은 인용 안에 키가 중복됩니다. ${source}`)
        } else if (page !== undefined && !validPage(page, keys.length)) {
          errors.push(`${label} — ${pageHelp}`)
        } else {
          citations.push({ ...pos, source, keys, page })
        }
      }
    }
  }
  if (errors.length) throw new Error(errors.join('\n'))
  if (!citations.length) throw new Error('본문에 \\cite{키}가 없습니다. 원고 파일을 선택하세요.')
  if (!marker) throw new Error('참고문헌을 넣을 문단에 \\references{문헌.bib}를 추가하세요.')
  return { citations, marker }
}
