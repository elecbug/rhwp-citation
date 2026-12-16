import { plugins } from '@citation-js/core'
import '@citation-js/plugin-csl'
import type { Reference } from './bibtex.ts'
import { formattedText, type FormattedText, type OutputMode } from './fonting.ts'
import { charCount } from './markers.ts'

// Reuse citeproc's handling of emphasis, nested markup, quoting and escaping
// for BibTeX fields that the selected bibliography layout did not print.
const csl = plugins.config.get('@csl')
const supplementStyle = 'rhwp-supplement'
csl.styles.add(supplementStyle, `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text">
  <info><title>Supplementary fields</title><id>urn:rhwp:supplement</id></info>
  <citation><layout><text variable="title"/></layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`)

export function withFallbackFields(item: Reference): Reference {
  // In classic @inbook the title identifies the whole book. A chapter with
  // its own title and a separate booktitle already has both CSL fields.
  if (item.type === 'chapter' && item.title && !item['container-title']) {
    return { ...item, type: 'book' }
  }
  if (item.title || item.author?.length || item.editor?.length) return item
  // @misc can consist solely of a note or a link. Keep the URL case intact
  // even in title-case styles and avoid printing it again as a separate link.
  const title = item.note || item.extras.howpublished || item.extras.addendum || item.URL
  if (!title) return item
  if (title === item.URL) return { ...item, URL: undefined, title: `<span class="nocase">${title}</span>` }
  return { ...item, title }
}

function comparable(value: string) {
  return value.normalize('NFC').toLowerCase()
    // Citeproc applies smart punctuation to prose, including series names.
    .replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/[‐‑–]/gu, '-')
    .replace(/<\/?(?:i|b|u|sub|sup|span)(?: [^>]*)?>/gu, '')
    .replace(/https?:\/\/(?:dx\.)?doi\.org\/|\bdoi\s*:\s*/gu, '')
    .replace(/https?:\/\/arxiv\.org\/(?:abs|pdf)\/|\barxiv:\s*/gu, 'arxiv:')
    .replace(/[\s\u00a0]+/gu, ' ').trim().replace(/[.,;:]+$/u, '')
}

function separator(text: string) {
  if (!text) return ''
  return /[.!?。！？…,;:][”’"']?$/u.test(text) ? ' ' : '. '
}

function remainingFields(item: Reference, printed: string) {
  const { extras } = item
  const body = printed.replace(/^(?:\[\d+\]|\d+\.)\s+/u, '')
  let text = ''
  function present(key: string, identifier = false) {
    const needle = comparable(key)
    // Chapter DOIs and publisher URLs often embed an ISBN or ISSN. They
    // are not an independently printed book or journal identifier.
    const output = body + ' ' + text
    const visible = identifier ? output.replace(/\b(?:https?:\/\/|10\.\d{4,9}\/)\S+/giu, ' ') : output
    // A short value like "AI" must not disappear inside a word like "main".
    const literal = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return !needle || new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, 'u')
      .test(comparable(visible))
  }
  function add(value?: string, key = value, identifier = false) {
    if (!value || !key || present(key, identifier)) return
    text += separator(text) + value.trim()
  }
  add(extras.howpublished)
  if (['book', 'chapter', 'paper-conference'].includes(item.type)) {
    add(item['collection-title'])
    const chapter = item['chapter-number']
    if (chapter && !present(`ch. ${chapter}`) && !present(`chap. ${chapter}`)) add(`Chapter ${chapter}`)
    const pages = String(item.page ?? '').replaceAll('-', '–')
    if (pages && !/\bpp?\.\s*\d/iu.test(body) && !present(pages)) {
      add(`${/[–,]/u.test(pages) ? 'pp.' : 'p.'} ${pages}`)
    }
  }
  add(extras.organization)
  add(extras.school)
  add(extras.institution)
  add(item['event-title'])
  add(extras.venue)
  if (extras.eid) add(`Art. no. ${extras.eid}`, extras.eid, true)
  if (item.status) add(item.status[0].toUpperCase() + item.status.slice(1))
  add(item.note)
  add(extras.addendum)
  if (item.version && !present(`v. ${item.version}`) && !present(`(${item.version})`)) {
    add(`Version ${item.version}`)
  }
  const arxiv = extras.eprint?.match(/^arxiv:(\S+)(?: (\[.+\]))?$/i)
  if (arxiv && present(`arXiv:${arxiv[1]}`)) {
    if (arxiv[2] && !present(arxiv[2])) {
      if (comparable(text).endsWith(`arxiv:${arxiv[1].toLowerCase()}`)) text += ' ' + arxiv[2]
      else add(arxiv[2])
    }
  } else {
    add(extras.eprint)
  }
  for (const key of ['ISBN', 'ISSN', 'PMID', 'PMCID'] as const) {
    if (item[key]) add(`${key} ${item[key]}`, item[key], true)
  }
  if (item.DOI) add(`https://doi.org/${item.DOI}`, item.DOI)
  add(item.URL)
  const accessed = item.accessed?.['date-parts']?.[0]
  if (accessed?.length) {
    const date = accessed.map((part, i) => i ? String(part).padStart(2, '0') : part).join('-')
    // A title containing "cited" or a bare "Retrieved <URL>" omits the date.
    const label = new RegExp(`\\b(?:accessed|cited|retrieved|viewed)\\b[^/\\]]{0,26}\\b${accessed[0]}\\b`, 'iu')
    if (!label.test(printed + ' ' + text)) add(`Accessed ${date}`, date)
  }
  return text
}

export function renderFragments(values: string[], mode: OutputMode): FormattedText[] {
  if (!values.length) return []
  const fields = values.map((title, i) => ({ id: `extra-${i}`, type: 'document' as const, title }))
  const engine = csl.engine(fields, supplementStyle, 'en-US', mode)
  engine.updateItems(fields.map(field => field.id), true)
  const [meta, rows]: [{ entry_ids: string[][] }, string[]] = engine.makeBibliography()
  if (rows.length !== fields.length || fields.some(({ id }, i) => meta.entry_ids[i]?.[0] !== id)) {
    throw new Error('서지의 추가 정보와 문헌 순서가 일치하지 않습니다.')
  }
  return rows.map(row => formattedText(row, mode))
}

export function addSupplements(entries: FormattedText[], items: Reference[], mode: OutputMode) {
  const fields = entries.map((entry, i) => ({ entry, title: remainingFields(items[i], entry.text) }))
    .filter(field => field.title)
  const fragments = renderFragments(fields.map(field => field.title), mode)
  for (const [i, extra] of fragments.entries()) {
    const { entry } = fields[i]
    const prefix = entry.text + separator(entry.text)
    const offset = charCount(prefix)
    entry.text = prefix + extra.text
    if (separator(extra.text) === '. ' && !/https?:\/\/\S+$/iu.test(extra.text)) entry.text += '.'
    for (const { start, end, props } of extra.runs) {
      entry.runs.push({ start: offset + start, end: offset + end, props })
    }
  }
}
