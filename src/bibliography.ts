import { plugins, type CSL } from '@citation-js/core'
import '@citation-js/plugin-bibtex'
import '@citation-js/plugin-csl'
import * as bundled from '#csl-styles'
import { charCount, positionLabel, validKey, type Citation } from './markers.ts'
import { selectStyles, styles, usesNumbering, type Style, type StyleChoice, type StylePair } from './styles.ts'

export type { Style, StyleChoice, StylePair } from './styles.ts'
export type BibliographyOptions = { italicJournal?: boolean }
type JournalRange = { index: number, start: number, end: number }

const csl = plugins.config.get('@csl')
for (const [name, xml] of Object.entries(bundled)) csl.styles.add(name, xml)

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

type Cluster = {
  citationID: string
  citationItems: { id: string, locator?: string, label?: string }[]
  properties: { noteIndex: number }
}

// citeproc-js keeps disambiguation and the normalized fields in its registry.
type Processor = {
  rebuildProcessorState(clusters: Cluster[], format: 'text'): [string, number, string][]
  updateItems(ids: string[], noSort: boolean): string[]
  makeBibliography(): [{ entry_ids: string[][] }, string[]]
  registry: {
    registry: Record<string, { disambig: { year_suffix: string | false } }>
    refhash: Record<string, CSL>
  }
}

function processor(data: CSL[], style: Style): Processor {
  return csl.engine(data, styles[style].csl, 'en-US', 'text')
}

function renderInline(engine: Processor, citations: Citation[], used: Map<string, CSL>, style: Style) {
  const numbers = new Map([...used.keys()].map((key, i) => [key, i + 1]))
  const clusters = citations.map(({ keys, page }, i) => ({
    citationID: `cite-${i}`,
    citationItems: keys.map(key => ({
      id: String(used.get(key)!.id),
      ...(page && { locator: page, label: 'page' }),
    })),
    properties: { noteIndex: 0 },
  }))
  // Resolve all clusters together, including citations that disambiguate earlier ones.
  const rendered = engine.rebuildProcessorState(clusters, 'text')
  return citations.map(({ keys, page }, i) => {
    if (style === 'numeric') {
      const ids = keys.map(key => numbers.get(key)!).sort((a, b) => a - b)
      return `[${ids.join(', ')}${page ? `, ${page}쪽` : ''}]`
    }
    // The bundled Vancouver CSL omits locators. Keep the user's page explicit.
    if (style === 'vancouver' && page) {
      return `(${numbers.get(keys[0])}, ${page.includes('–') ? 'pp.' : 'p.'} ${page})`
    }
    return plainText(rendered[i][2])
  })
}

// Render a second copy with only the journal fields masked, after sorting and
// disambiguation. This identifies the printed field even when the article title
// repeats it, or CSL changes case, shortens a name or strips periods.
function findJournalRanges(engine: Processor, order: string[], references: string[],
  formatRow: (row: string, index: number) => string): JournalRange[] {
  const { refhash } = engine.registry
  const masked = { ...refhash }
  let marker = '\uE000'
  while (references.some(text => text.includes(marker))) marker += marker
  const indices: number[] = []
  for (const [index, id] of order.entries()) {
    const item = refhash[id]
    if (item.type !== 'article-journal') continue
    const fields = ['container-title', 'container-title-short', 'journalAbbreviation'] as const
    if (!fields.some(key => item[key])) continue
    masked[id] = { ...item }
    for (const key of fields) if (item[key]) masked[id][key] = marker
    indices.push(index)
  }
  if (!indices.length) return []

  const ranges: JournalRange[] = []
  try {
    engine.registry.refhash = masked
    const [meta, rows] = engine.makeBibliography()
    for (const index of indices) {
      const text = references[index]
      const probe = formatRow(rows[index], index)
      if (probe === text) continue // The style omitted this field.
      const [before, after, extra] = probe.split(marker)
      // A title ending in a question mark or closing quote can absorb the
      // separator that follows the placeholder in the second rendering.
      const suffix = after && !text.endsWith(after) ? after.replace(/^[.,:;!?]/u, '') : after
      if (meta.entry_ids[index]?.[0] !== order[index] || extra !== undefined || suffix === undefined ||
          !text.startsWith(before) || !text.endsWith(suffix) || before.length + suffix.length >= text.length) {
        throw new Error(`참고문헌 ${index + 1}번째 항목에서 학술지명 범위를 확인할 수 없습니다.`)
      }
      ranges.push({ index, start: charCount(before), end: charCount(text) - charCount(suffix) })
    }
  } finally {
    // Citation.js reuses the processor across compilations in the browser.
    engine.registry.refhash = refhash
  }
  return ranges
}

function renderList(inline: Processor, data: CSL[], pair: StylePair, options: BibliographyOptions) {
  const { citation, bibliography } = pair
  const body = styles[citation]
  const list = styles[bibliography]
  const numbered = usesNumbering(pair)
  const ids = data.map(item => String(item.id))
  let engine = inline
  if (body.csl !== list.csl) {
    engine = processor(data, bibliography)
    // Numeric labels must keep first-mention order even with an author-sorted style.
    engine.updateItems(ids, numbered)
    if (body.kind === 'author-date') {
      // Transfer a/b by stable item ID, before CSL formats the date. A year may
      // also occur in the title, DOI or page range, so never rewrite rendered text.
      for (const id of ids) {
        engine.registry.registry[id].disambig.year_suffix = inline.registry.registry[id].disambig.year_suffix
      }
    }
  }
  const [meta, rows] = engine.makeBibliography()
  const order = meta.entry_ids.map(([id]) => id)
  const included = new Set(order)
  if (rows.length !== ids.length || included.size !== ids.length ||
      ids.some((id, i) => !included.has(id) || (numbered && id !== order[i]))) {
    throw new Error('인용 목록과 참고문헌의 항목 또는 번호가 일치하지 않습니다.')
  }
  function formatRow(row: string, i: number) {
    const text = plainText(row)
    if (bibliography === 'numeric') {
      const prefix = `${i + 1}. `
      if (!text.startsWith(prefix)) throw new Error('참고문헌 번호가 일치하지 않습니다.')
      return `[${i + 1}] ${text.slice(prefix.length)}`
    }
    if (numbered && list.kind !== 'number') {
      const prefix = citation === 'vancouver' ? `${i + 1}.` : `[${i + 1}]`
      return `${prefix} ${text}`
    }
    return text
  }
  const references = rows.map(formatRow)
  const journalRanges = options.italicJournal ? findJournalRanges(engine, order, references, formatRow) : []
  return { references, journalRanges }
}

export function formatCitations(citations: Citation[], library: Map<string, CSL>, choice: StyleChoice,
  options: BibliographyOptions = {}) {
  const pair = selectStyles(choice)
  const used = new Map<string, CSL>()
  for (const { keys } of citations) {
    for (const key of keys) used.set(key, library.get(key)!)
  }
  const data = [...used.values()]
  const inline = processor(data, pair.citation)
  const replacements = renderInline(inline, citations, used, pair.citation)
  return {
    replacements,
    ...renderList(inline, data, pair, options),
    unused: [...library.keys()].filter(key => !used.has(key)),
  }
}
