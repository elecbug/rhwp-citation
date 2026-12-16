import { formatCitations, parseBib, resolveCitations, type BibliographyOptions, type StyleChoice } from './bibliography.ts'
import { charCount, scan } from './markers.ts'
import type { FontRun, FormattedText, OutputMode } from './fonting.ts'

export type ReadBib = (path: string) => string
export type CompileOptions = BibliographyOptions & {
  bibtex?: (bib: string, keys: string[], mode: OutputMode) => Map<string, FormattedText>
}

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
export function compileBody(body: string[][], readBib: ReadBib, style: StyleChoice, options?: CompileOptions) {
  const { citations: commands, marker } = scan(body)
  const bib = readBib(marker.path)
  const library = parseBib(bib)
  const citations = resolveCitations(commands, library)
  const classic = options?.bibtex?.bind(null, bib)
  const { replacements, references: entries, referenceKeys, unused } =
    formatCitations(citations, library, style, options, classic)
  const references = entries.map(entry => entry.text)
  const edits = citations.map((citation, i) => ({ ...citation, replacement: replacements[i].text }))
  const fontRuns: (FontRun & { section: number, paragraph: number })[] = []
  const output = body.map(section => section.slice())
  // Edits use original positions. Font runs use final positions, after earlier
  // inline replacements and the expansion of the references paragraph.
  let shift = 0
  for (const [i, edit] of edits.entries()) {
    const { section, paragraph, source, replacement } = edit
    if (edits[i - 1]?.section !== section || edits[i - 1]?.paragraph !== paragraph) shift = 0
    const offset = edit.offset + shift
    const chars = Array.from(output[section][paragraph])
    output[section][paragraph] = chars.slice(0, offset).join('') + replacement +
      chars.slice(offset + charCount(source)).join('')
    const afterList = section === marker.section && paragraph > marker.paragraph
    for (const { start, end, props } of replacements[i].runs) {
      fontRuns.push({ section, paragraph: afterList ? paragraph + entries.length - 1 : paragraph,
        start: offset + start, end: offset + end, props })
    }
    shift += charCount(replacement) - charCount(source)
  }
  output[marker.section].splice(marker.paragraph, 1, ...references)
  for (const [i, entry] of entries.entries()) {
    for (const run of entry.runs) {
      fontRuns.push({ ...run, section: marker.section, paragraph: marker.paragraph + i })
    }
  }
  return { output, marker, edits, references, referenceKeys, fontRuns, unused, library }
}

export function compileText(text: string, readBib: ReadBib, style: StyleChoice = 'numeric',
  options?: CompileOptions) {
  const newline = text.match(/\r\n?|\n/)?.[0] ?? '\n'
  const plan = compileBody([text.split(/\r\n?|\n/)], readBib, style, options)
  const bytes = new TextEncoder().encode(plan.output[0].join(newline))
  return { ...plan, bytes }
}
