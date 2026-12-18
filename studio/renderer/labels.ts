import { charCount, type Citation } from '../../src/markers.ts'

// Use the same ordering as the library. The + sign is an editing cue for
// a group, independent of the requested in-text and bibliography styles.
export function citationLabels(edits: Citation[], referenceKeys: string[]) {
  const numbers = new Map(referenceKeys.map((key, i) => [key, i + 1]))
  const labels = new Map<string, string>()
  for (const { source, keys } of edits) {
    const first = numbers.get(keys[0])
    if (!first) continue
    const label = '[' + first + (keys.length > 1 ? '+' : '') + ']'
    if (label.length < charCount(source)) labels.set(source, label)
  }
  return labels
}

// Positions in a previous compilation may already be stale after typing.
// Look up the exact original command at the live caret, in Unicode scalars.
export function commandAt(text: string, offset: number, direction = 0) {
  for (const match of text.matchAll(/(?<![\\₩￦])[\\₩￦]cite(?:\[[^\[\]\r\n]*\])?\{[^{}\r\n]*\}/gu)) {
    const source = match[0]
    const start = charCount(text.slice(0, match.index))
    if (start > offset) return
    const end = start + charCount(source)
    if ((offset > start && offset < end) || (direction < 0 && offset === end) || (direction > 0 && offset === start))
      return { start, end, source }
  }
}

export function foldedAt(text: string, offset: number, labels: Map<string, string>, direction = 0) {
  const span = commandAt(text, offset, direction)
  return span && labels.has(span.source) ? span : undefined
}
