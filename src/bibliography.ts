import { plugins, type CSL } from '@citation-js/core'
import '@citation-js/plugin-csl'
import * as bundled from '#csl-styles'
import { displayTitle, type Reference } from './bibtex.ts'
import { positionLabel, type Citation } from './markers.ts'
import { formattedText, type FormattedText, type OutputMode } from './fonting.ts'
import { selectStyles, styles, usesNumbering, type Style, type StyleChoice, type StylePair } from './styles.ts'
import { addSupplements, withFallbackFields } from './supplements.ts'

export { displayTitle, parseBib } from './bibtex.ts'
export type { Style, StyleChoice, StylePair } from './styles.ts'
export type BibliographyOptions = {
  fonting?: boolean
  compressCitations?: boolean
  strictCsl?: boolean
}

const csl = plugins.config.get('@csl')
for (const [name, xml] of Object.entries(bundled)) csl.styles.add(name, xml)

// A stable key wins over an exact title. Never guess between homonyms.
export function resolveCitations(citations: Citation[], library: Map<string, CSL>) {
  const titles = new Map<string, string[]>()
  for (const [key, book] of library) {
    const title = displayTitle(book)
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

type Processor = {
  rebuildProcessorState(clusters: Cluster[], format: OutputMode): [string, number, string][]
  updateItems(ids: string[], noSort: boolean): string[]
  makeBibliography(section?: { include: { field: string, value: string }[] }): [{ entry_ids: string[][] }, string[]]
  bibliography: { opt: { inheritedAttributes: Record<string, unknown> } }
  registry: { registry: Record<string, { disambig: { year_suffix: string | false } }> }
}

function processor(data: CSL[], style: Style, mode: OutputMode): Processor {
  const name = styles[style].csl
  if (mode === 'text') return csl.engine(data, name, 'en-US', mode)
  const variant = `rhwp-${name}`
  if (!csl.styles.has(variant)) {
    // citeproc-js strips italics from individual non-Roman text variables.
    // Move the same decoration onto a one-field group to retain it in Korean.
    const xml = csl.styles.get(name).replace(
      /<text\b(?=[^<>]*\bvariable=)([^<>]*) font-style="italic"([^<>]*)\/>/g,
      '<group font-style="italic"><text$1$2/></group>')
    csl.styles.add(variant, xml)
  }
  return csl.engine(data, variant, 'en-US', mode)
}

// For a run of two numbers keep both labels. Sorting is local to the citation,
// so it never changes the order in which references were first assigned IDs.
function numberGroup(numbers: number[], style: Style, compress: boolean) {
  const labels: string[] = []
  const label = (n: number) => style === 'ieee' ? `[${n}]` : String(n)
  numbers.sort((a, b) => a - b)
  for (let i = 0; i < numbers.length; i++) {
    let end = i
    if (compress) {
      while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end++
    }
    if (end - i >= 2) {
      labels.push(`${label(numbers[i])}–${label(numbers[end])}`)
      i = end
    } else {
      labels.push(label(numbers[i]))
    }
  }
  if (style === 'vancouver') return `(${labels.join(',')})`
  if (style === 'ieee') return labels.join(', ')
  return `[${labels.join(', ')}]`
}

function numberCitation(ids: number[], style: Style, page?: string, compress = style === 'vancouver') {
  if (!page) return numberGroup(ids, style, compress)
  if (style === 'numeric') return `[${ids[0]}, ${page}쪽]`
  const locator = `${ids[0]}, ${page.includes('–') ? 'pp.' : 'p.'} ${page}`
  return style === 'vancouver' ? `(${locator})` : `[${locator}]`
}

function renderInline(engine: Processor, citations: Citation[], used: Map<string, CSL>, style: Style,
  mode: OutputMode, compress?: boolean): FormattedText[] {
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
  const rendered = engine.rebuildProcessorState(clusters, mode)
  return citations.map(({ keys, page }, i) => {
    if (style === 'numeric' || (style === 'vancouver' && page) ||
        (styles[style].kind === 'number' && !page && compress !== undefined)) {
      const ids = keys.map(key => numbers.get(key)!)
      return { text: numberCitation(ids, style, page, compress), runs: [] }
    }
    return formattedText(rendered[i][2], mode)
  })
}

function renderList(inline: Processor, data: Reference[], pair: StylePair, mode: OutputMode,
  strictCsl = false) {
  const { citation, bibliography } = pair
  const body = styles[citation]
  const list = styles[bibliography]
  const numbered = usesNumbering(pair)
  const ids = data.map(item => String(item.id))
  let engine = inline
  if (body.csl !== list.csl) {
    engine = processor(data, bibliography, mode)
    // Numeric labels must keep first-mention order even with an author-sorted style.
    engine.updateItems(ids, numbered)
    if (body.kind === 'author-date') {
      // Transfer a/b by stable item ID before CSL formats the date.
      for (const id of ids) {
        engine.registry.registry[id].disambig.year_suffix = inline.registry.registry[id].disambig.year_suffix
      }
    }
  }
  const [meta, rows] = engine.makeBibliography()
  const order = meta.entry_ids.map(([id]) => id)
  // APA usually ends a truncated list with the final author's name. The
  // final author is unknown for BibTeX "and others". Re-render just those
  // entries with an explicit et al., keeping complete long lists unchanged.
  const options = engine.bibliography.opt
  const attrs = options.inheritedAttributes
  if (attrs['et-al-use-last']) {
    const include = data.filter(item => [item.author, item.editor].some(
      names => names?.at(-1)?.['dropping-particle'] === 'et al.'))
      .map(item => ({ field: 'id', value: String(item.id) }))
    if (include.length) {
      // Citation.js caches engines. Never leave the fallback active for a
      // later document or change the shared style's original attributes.
      options.inheritedAttributes = { ...attrs, 'et-al-use-last': false, 'delimiter-precedes-et-al': 'always' }
      try {
        const [ids, alternate] = engine.makeBibliography({ include })
        const fallback = new Map(ids.entry_ids.map(([id], i) => [id, alternate[i]]))
        for (const [i, id] of order.entries()) rows[i] = fallback.get(id) ?? rows[i]
      } finally {
        options.inheritedAttributes = attrs
      }
    }
  }
  const included = new Set(order)
  if (rows.length !== ids.length || included.size !== ids.length ||
      ids.some((id, i) => !included.has(id) || (numbered && id !== order[i]))) {
    throw new Error('인용 목록과 참고문헌의 항목 또는 번호가 일치하지 않습니다.')
  }
  const entries = rows.map((row, i) => {
    let text = row.trim()
    if (bibliography === 'numeric') {
      const prefix = `${i + 1}. `
      if (!text.startsWith(prefix)) throw new Error('참고문헌 번호가 일치하지 않습니다.')
      text = `[${i + 1}] ${text.slice(prefix.length)}`
    } else if (numbered && list.kind !== 'number') {
      const prefix = citation === 'vancouver' ? `${i + 1}.` : `[${i + 1}]`
      text = `${prefix} ${text}`
    }
    return formattedText(text, mode)
  })
  if (!strictCsl) {
    const byId = new Map(data.map(item => [String(item.id), item]))
    addSupplements(entries, order.map(id => byId.get(id)!), mode)
  }
  return { entries, order }
}

export function formatCitations(citations: Citation[], library: Map<string, Reference>, choice: StyleChoice,
  options: BibliographyOptions = {},
  classic?: (keys: string[], mode: OutputMode) => Map<string, FormattedText>) {
  const pair = selectStyles(choice)
  const mode: OutputMode = options.fonting ? 'rhwp' : 'text'
  const used = new Map<string, Reference>()
  for (const { keys } of citations) {
    for (const key of keys) used.set(key, library.get(key)!)
  }
  const unused = [...library.keys()].filter(key => !used.has(key))
  if (classic) {
    if (styles[pair.citation].kind !== 'number') throw new Error('--bst는 번호형 본문 양식과 함께 사용하세요.')
    const keys = [...used].map(([key, item]) => item['citation-key'] || key)
    const list = classic(keys, mode)
    const numbers = new Map([...list.keys()].map((key, i) => [key, i + 1]))
    const replacements = citations.map(({ keys, page }) => ({
      text: numberCitation(keys.map(key => numbers.get(key)!), pair.citation, page, options.compressCitations),
      runs: [],
    }))
    return { replacements, references: [...list.values()], referenceKeys: [...list.keys()], unused }
  }
  const data = [...used.values()].map(item => options.strictCsl ? item : withFallbackFields(item))
  const inline = processor(data, pair.citation, mode)
  const replacements = renderInline(inline, citations, used, pair.citation, mode, options.compressCitations)
  const { entries, order } = renderList(inline, data, pair, mode, options.strictCsl)
  const keysById = new Map([...used].map(([key, item]) => [String(item.id), key]))
  const referenceKeys = order.map(id => keysById.get(id)!)
  return { replacements, references: entries, referenceKeys, unused }
}
