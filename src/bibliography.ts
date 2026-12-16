import { plugins, type CSL } from '@citation-js/core'
import '@citation-js/plugin-bibtex'
import '@citation-js/plugin-csl'
import { positionLabel, validKey, type Citation } from './markers.ts'

export type Style = 'numeric' | 'apa'

export function parseBib(bib: string) {
  let entries: CSL[]
  try {
    // Force a local BibTeX/BibLaTeX parser. Never auto-detect a URL or a DOI.
    entries = plugins.input.chain(bib, {
      forceType: '@biblatex/text', target: '@csl/list+object',
      generateGraph: false, maxChainLength: 5, strict: true,
    })
  } catch (error) {
    throw new Error(`.bib 구문 오류 — ${error instanceof Error ? error.message : error}`)
  }
  if (!entries.length) throw new Error('.bib 파일에 문헌이 없습니다.')
  const library = new Map<string, CSL>()
  for (const entry of entries) {
    const key = String(entry.id).normalize('NFC')
    if (!validKey(key)) throw new Error(`사용할 수 없는 문헌 키입니다. ${key}`)
    if (library.has(key)) throw new Error(`.bib에서 키가 중복됩니다. ${key}`)
    // Keep user keys outside the processor's internal object keys.
    library.set(key, { ...entry, id: `ref-${library.size}` })
  }
  return library
}

// Each reference occupies one real paragraph. No HTML, fields or CSL metadata.
function plainText(value: string) {
  const text = value.trim().replace(/[\r\n\t]+/gu, ' ')
  if (!text || text.includes('CSL STYLE ERROR')) {
    throw new Error('서지 정보를 조판할 수 없습니다. 문헌의 제목과 저자를 확인하세요.')
  }
  return text
}

// A stable key wins over an exact title. Never guess between homonyms.
export function resolveCitations(citations: Citation[], library: Map<string, CSL>) {
  const titles = new Map<string, string[]>()
  for (const [key, book] of library) {
    const title = book.title?.trim().normalize('NFC')
    if (!title) continue
    const keys = titles.get(title) ?? []
    keys.push(key)
    titles.set(title, keys)
  }
  const errors: string[] = []
  const resolved = citations.map(citation => {
    const keys = citation.keys.map(name => {
      if (library.has(name)) return name
      const matches = titles.get(name) ?? []
      if (matches.length === 1) return matches[0]
      const reason = matches.length
        ? `같은 제목의 문헌이 여러 편입니다. 키를 지정하세요. ${matches.join(', ')}`
        : `.bib에 없는 키 또는 제목입니다. ${name}`
      errors.push(`${positionLabel(citation)} — ${reason}`)
      return name
    })
    if (new Set(keys).size !== keys.length) {
      errors.push(`${positionLabel(citation)} — 한 인용에 같은 문헌이 두 번 들어갑니다. ${citation.source}`)
    }
    return { ...citation, keys }
  })
  if (errors.length) throw new Error(errors.join('\n'))
  return resolved
}

export function formatCitations(citations: Citation[], library: Map<string, CSL>, style: Style) {
  const used = new Map<string, CSL>()
  for (const { keys } of citations) {
    for (const key of keys) used.set(key, library.get(key)!)
  }

  // Register the entire manuscript together. Later citations can change earlier year suffixes.
  const numeric = style === 'numeric'
  const engine = plugins.config.get('@csl').engine([...used.values()], numeric ? 'vancouver' : 'apa', 'en-US', 'text')
  const clusters = citations.map(({ keys, page }, i) => ({
    citationID: `cite-${i}`,
    citationItems: keys.map(key => ({
      id: used.get(key)!.id,
      ...(page && { locator: page, label: 'page' }),
    })),
    properties: { noteIndex: 0 },
  }))
  const rendered: [string, number, string][] = engine.rebuildProcessorState(clusters, 'text')
  const [meta, rows]: [{ entry_ids: string[][] }, string[]] = engine.makeBibliography()
  const numbers = new Map(meta.entry_ids.map(([id], i) => [id, i + 1]))
  if (rows.length !== used.size || numbers.size !== used.size ||
      [...used.values()].some(item => !numbers.has(String(item.id)))) {
    throw new Error('인용 목록과 참고문헌의 항목이 일치하지 않습니다.')
  }

  const replacements = citations.map((cite, i) => {
    if (!numeric) return plainText(rendered[i][2])
    const ids = cite.keys.map(key => numbers.get(String(used.get(key)!.id))!)
    const locator = cite.page ? `, ${cite.page}쪽` : ''
    return `[${ids.sort((a, b) => a - b).join(', ')}${locator}]`
  })
  return {
    replacements,
    references: rows.map((row, i) => {
      const text = plainText(row)
      if (!numeric) return text
      const prefix = `${i + 1}. `
      if (!text.startsWith(prefix)) throw new Error('참고문헌 번호가 일치하지 않습니다.')
      return `[${i + 1}] ${text.slice(prefix.length)}`
    }),
    unused: [...library.keys()].filter(key => !used.has(key)),
  }
}
