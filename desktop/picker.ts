// Bundled into the Windows app. No file, network or clipboard access here.
import { displayTitle, parseBib, type Reference } from '../src/bibtex.ts'
import { citeCommand } from '../src/markers.ts'

// Index accent-free Latin spellings as well. A Korean IME may produce either
// decomposed or precomposed Hangul, so return to NFC before matching.
const fold = (value: string) => value.normalize('NFKD').toLowerCase()
  .replace(/(\p{Script=Latin})\p{Mark}+/gu, '$1').normalize('NFC').trim()
const oneLine = (s: string) => s.replace(/\s+/gu, ' ').trim()

function record(key: string, item: Reference) {
  const people = (item.author?.length ? item.author : item.editor) ?? []
  const authors = people.map(person => person.literal ||
    [person.given, person['non-dropping-particle'], person.family, person.suffix].filter(Boolean).join(' '))
  const year = item.issued?.['date-parts']?.[0]?.[0]
  const title = displayTitle(item) || item.note?.replace(/<[^>]*>/gu, '') || item.URL || '제목 없음'
  const source = item['container-title'] || item.publisher || item.extras.organization || item.DOI
  const truncated = people.at(-1)?.['dropping-particle'] === 'et al.'
  const label = authors.slice(0, 3).join(', ') +
    (truncated ? ' 외' : authors.length > 3 ? ` 외 ${authors.length - 3}명` : '')
  const details = [label, year, source].filter(Boolean).join('  ·  ').replace(/<[^>]*>/gu, '')
  return {
    key, title: oneLine(title), details: oneLine(details),
    keyFolded: fold(key),
    search: fold([key, title, ...authors, year, source, item.DOI, item.URL, item['container-title-short']]
      .filter(Boolean).join(' ')),
  }
}

type Row = ReturnType<typeof record>
let rows: Row[] = []

export function load(bib: string) {
  // On failure never leave an outdated library selectable.
  rows = []
  const data = parseBib(bib.replace(/^\uFEFF/u, ''))
  rows = Array.from(data, ([key, item]) => record(key, item))
  return rows
}

export function search(query: string) {
  const key = query.trim().normalize('NFC')
  const term = fold(query)
  const words = term.split(/\s+/u)
  const exact: number[] = [], prefixes: number[] = [], others: number[] = []
  for (let i = 0; i < rows.length; i++) {
    const { keyFolded, search } = rows[i]
    if (rows[i].key === key) exact.unshift(i)
    else if (term && keyFolded === term) exact.push(i)
    else if (term && keyFolded.startsWith(term)) prefixes.push(i)
    else if (!term || words.every(word => search.includes(word))) others.push(i)
  }
  return exact.concat(prefixes, others)
}

export function format(indices: number[], mode: string, value: string) {
  if (mode === 'references') {
    const path = value.trim().replace(/[\\₩￦]/gu, '/')
    if (!path || !/\.bib$/iu.test(path) || /[{}:\p{Cc}]/u.test(path) ||
        path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error('원고 폴더 기준의 상대 경로를 입력하세요. 예) refs/paper.bib')
    }
    return `\\references{${path}}`
  }
  if (mode !== 'cite' && mode !== 'keys') throw new Error('삽입 형식을 선택하세요.')
  if (!indices.length || new Set(indices).size !== indices.length) throw new Error('문헌을 다시 선택하세요.')
  const keys = indices.map(index => {
    if (!Number.isInteger(index) || !rows[index]) throw new Error('문헌을 다시 선택하세요.')
    return rows[index].key
  })
  if (mode === 'keys') return keys.join(',')
  return citeCommand(keys, value)
}
