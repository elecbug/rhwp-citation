import { formatCitations, parseBib, resolveCitations, type BibliographyOptions, type StyleChoice } from './bibliography.ts'
import { charCount, scan } from './markers.ts'

export type ReadBib = (path: string) => string

export function utf8(bytes: Uint8Array, name: string) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${name} 파일을 UTF-8로 저장하세요.`)
  }
}

export function outputName(name: string) {
  return name.replace(/\.(hwpx?|txt)$/i, '.compiled$&')
}

// The same plan drives the text preview, the HWP edits and the round-trip check.
export function compileBody(body: string[][], readBib: ReadBib, style: StyleChoice, options?: BibliographyOptions) {
  const { citations: commands, marker } = scan(body)
  const library = parseBib(readBib(marker.path))
  const citations = resolveCitations(commands, library)
  const { replacements, references, journalRanges, unused } = formatCitations(citations, library, style, options)
  const edits = citations.map((citation, i) => ({ ...citation, replacement: replacements[i] }))
  const output = body.map(section => section.slice())
  for (const { section, paragraph, offset, source, replacement } of edits.toReversed()) {
    const chars = Array.from(output[section][paragraph])
    output[section][paragraph] = chars.slice(0, offset).join('') + replacement +
      chars.slice(offset + charCount(source)).join('')
  }
  output[marker.section].splice(marker.paragraph, 1, ...references)
  return { output, marker, edits, references, journalRanges, unused, library }
}

export function compileText(text: string, readBib: ReadBib, style: StyleChoice = 'numeric') {
  const newline = text.match(/\r\n?|\n/)?.[0] ?? '\n'
  const plan = compileBody([text.split(/\r\n?|\n/)], readBib, style)
  const bytes = new TextEncoder().encode(plan.output[0].join(newline))
  return { ...plan, bytes }
}
