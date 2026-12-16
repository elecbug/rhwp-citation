import { plugins, type CSL } from '@citation-js/core'
import '@citation-js/plugin-bibtex'
import { validKey } from './markers.ts'

// A few BibTeX fields share a single CSL destination. Keep the public fields
// separately, without adding abstracts, files or private annotations to a list.
const publicFields = ['addendum', 'howpublished', 'organization', 'institution', 'school', 'venue'] as const
type Extras = Partial<Record<typeof publicFields[number] | 'eprint' | 'eid', string>>
export type Reference = CSL & { extras: Extras, bibtexType: string }

export function displayTitle(book: CSL) {
  return book.title?.replace(/<\/?(?:i|b|u|sub|sup|span)(?: [^>]*)?>/giu, '').trim().normalize('NFC')
}

function toCsl(entries: unknown[]) {
  return plugins.input.chain(entries, {
    forceType: '@biblatex/entries+list', target: '@csl/list+object',
    generateGraph: false, maxChainLength: 5, strict: true,
  })
}

// Normalize frequent commands that the BibTeX plugin leaves verbatim. Delimit
// underline at the matching brace so other formatting can be nested inside.
function texValue(value: string) {
  const text = value
    .replace(/\\(?:protect|allowbreak|mbox|textnormal)(?![a-zA-Z])\s*/g, '')
    .replace(/\\(LaTeX|BibTeX|TeX)(?![a-zA-Z])(?:\{\})?/g, '$1')
    .replace(/\\(?:nolinkurl|path)(?=\s*\{)/g, '\\url')
    .replace(/\\doi(?=\s*\{)/g, 'doi: ')
    .replace(/\\href\s*\{(?:\\.|[^{}\\])*\}\s*(?=\{)/gu, '')
  if (!text.includes('\\underline')) return text
  const braces: boolean[] = []
  return text.replace(/\\underline\s*\{|\\.|[{}]/gu, token => {
    if (token.endsWith('{') && token !== '\\{') {
      const underline = token !== '{'
      braces.push(underline)
      if (underline) return '<u>'
    } else if (token === '}' && braces.pop()) return '</u>'
    return token
  })
}

export function parseTexFragments(values: string[]) {
  const rows = values.map((value, i) => ({
    type: 'misc', label: `extra-${i}`, properties: { note: texValue(value) },
  }))
  return toCsl(rows).map(item => item.note)
}

function parseEntries(bib: string): Reference[] {
  // Parse @string, concatenation and braces once. Pass the entire list to
  // the converter together so that crossref inheritance is still available.
  const rows = plugins.input.data(bib, '@biblatex/text')
  if (!rows.length) return []
  const extras: Extras[] = rows.map(() => ({}))
  const extraText: { index: number, key: typeof publicFields[number], value: string }[] = []
  for (const [index, { properties }] of rows.entries()) {
    for (const [key, value] of Object.entries(properties)) {
      if (typeof value === 'string' && !['url', 'doi', 'file', 'eprint'].includes(key)) {
        properties[key] = texValue(value)
      }
    }
    for (const key of publicFields) {
      if (properties[key]) extraText.push({ index, key, value: properties[key] })
    }
    const articleId = properties.eid || properties['article-number'] || properties.articleno || properties.articlenumber
    if (articleId) extras[index].eid = String(articleId)
    if (properties.eprint) {
      const type = properties.eprinttype || properties.archiveprefix
      const category = properties.eprintclass || properties.primaryclass
      const label = /^arxiv$/i.test(type) ? 'arXiv' : type || 'eprint'
      const id = String(properties.eprint).replace(/^(?:arxiv:\s*|https?:\/\/arxiv\.org\/abs\/)/i, '')
      const prefix = /^(?:arxiv:|https?:\/\/arxiv\.org\/abs\/)/i.test(properties.eprint) ? 'arXiv' : label
      if (/^(?:pubmed|pmid)$/i.test(prefix)) properties.pmid ??= id
      else extras[index].eprint = `${prefix}:${id}${category ? ` [${category}]` : ''}`
    }
  }
  if (extraText.length) {
    // Use the same local TeX value parser as note, including accents and emphasis.
    const converted = parseTexFragments(extraText.map(({ value }) => value))
    for (const [i, { index, key }] of extraText.entries()) extras[index][key] = converted[i]
  }
  const byKey = new Map(rows.map((row, index) => [row.label, index]))
  return toCsl(rows).map((item, i) => {
    // BibTeX crossref can supply the organization as well as the proceedings
    // title. Citation.js already resolves the standard CSL fields.
    const fields = { ...extras[i] }
    const parent = byKey.get(rows[i].properties.crossref)
    if (parent !== undefined) {
      for (const key of publicFields) fields[key] ??= extras[parent][key]
    }
    for (const role of ['author', 'editor'] as const) {
      // BibTeX reserves a trailing unbraced "and others". Citeproc-js
      // represents this explicit truncation on the last known person.
      const raw = rows[i].properties[role] ?? (parent !== undefined && rows[parent].properties[role])
      const people = item[role]
      if (people && people.length > 1 && people.at(-1)?.family === 'others' &&
          typeof raw === 'string' && /\s+and\s+others\s*$/u.test(raw)) {
        const last = people.at(-2)!
        item[role] = [...people.slice(0, -2), { ...last, 'dropping-particle': 'et al.' }]
      }
    }
    if (item.status === 'inpress') item.status = 'in press'
    // Citation.js returns BibLaTeX localization keys when a .bib omits
    // type. CSL expects the human-readable genre in the output locale.
    if (item.type === 'report' && item.genre === 'techreport') item.genre = 'Technical report'
    if (item.type === 'thesis') {
      if (item.genre === 'mathesis') item.genre = "Master's thesis"
      if (item.genre === 'phdthesis') item.genre = 'PhD dissertation'
    }
    if (item.DOI) {
      const prefix = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i
      item.DOI = item.DOI.trim().replace(prefix, '')
      if (item.URL && item.URL.replace(prefix, '').toLowerCase() === item.DOI.toLowerCase()) {
        delete item.URL
      }
    }
    return { ...item, extras: fields, bibtexType: rows[i].type }
  })
}

export function parseBib(bib: string) {
  let entries: Reference[]
  try {
    entries = parseEntries(bib)
  } catch (error) {
    throw new Error(`.bib 구문 오류 — ${error instanceof Error ? error.message : error}`)
  }
  if (!entries.length) throw new Error('.bib 파일에 문헌이 없습니다.')
  const library = new Map<string, Reference>()
  for (const entry of entries) {
    const key = String(entry.id).normalize('NFC')
    if (!validKey(key)) throw new Error(`사용할 수 없는 문헌 키입니다. ${key}`)
    if (library.has(key)) throw new Error(`.bib에서 키가 중복됩니다. ${key}`)
    // Keep user keys outside the processor's internal object keys.
    library.set(key, { ...entry, id: `ref-${library.size}` })
  }
  return library
}
