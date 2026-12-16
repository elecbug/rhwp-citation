import { HwpDocument } from '@rhwp/core'
import type { BibliographyOptions } from './bibliography.ts'
import type { StyleChoice } from './styles.ts'
import { compileBody, type ReadBib } from './compiler.ts'
import { charCount, hasCommand, positionLabel, type Position } from './markers.ts'
import { refreshPreview } from './preview.ts'

export function readBody(doc: HwpDocument) {
  return Array.from({ length: doc.getSectionCount() }, (_, s) =>
    Array.from({ length: doc.getParagraphCount(s) }, (_, p) =>
      doc.getTextRange(s, p, 0, doc.getParagraphLength(s, p))))
}

function checkScope(doc: HwpDocument) {
  const info = JSON.parse(doc.getDocumentInfo())
  if (info.encrypted || info.hwp3Variant) throw new Error('암호 없는 HWP 5 또는 HWPX 초고가 필요합니다.')
  const tokens = ['\\', '₩', '￦'].flatMap(prefix =>
    ['cite{', 'cite[', 'references{'].map(name => prefix + name))
  for (const command of tokens) {
    const hits: { cellContext?: object, cellPath?: object, equationControl?: number }[] =
      JSON.parse(doc.searchAllText(command, true, true))
    if (hits.some(hit => hit.cellContext || hit.cellPath || hit.equationControl !== undefined)) {
      throw new Error(`표·글상자·수식에서 ${command}를 발견했습니다. 일반 본문으로 옮겨 주세요.`)
    }
  }

  // searchAllText omits notes and headers. Their own APIs expose the text.
  const starts: number[] = JSON.parse(doc.getSectionStarts())
  const controls: { ctrlId: string, list: number, para: number, controlIndex: number }[] =
    JSON.parse(doc.getControls())
  for (const { ctrlId, list, para, controlIndex } of controls) {
    if (list !== 0 || (ctrlId !== 'fn' && ctrlId !== 'en')) continue
    const section = starts.findLastIndex(start => start <= para)
    const raw = doc.getFootnoteInfo(section, para - starts[section], controlIndex)
    const { texts } = JSON.parse(raw.replace(/[\n\r\t]/g, ' '))
    if (texts.some(hasCommand)) {
      throw new Error(`${section + 1}구역 각주·미주에 인용 명령이 있습니다. 일반 본문으로 옮겨 주세요.`)
    }
  }
  for (const section of starts.keys()) {
    for (const header of [true, false]) {
      for (const applyTo of [0, 1, 2]) {
        const { text } = JSON.parse(doc.getHeaderFooter(section, header, applyTo))
        if (text && hasCommand(text)) {
          throw new Error(`${section + 1}구역 머리말·꼬리말에 인용 명령이 있습니다. 일반 본문으로 옮겨 주세요.`)
        }
      }
    }
  }
}

function checkRange(doc: HwpDocument, pos: Position & { source: string }) {
  const { section, paragraph, offset, source } = pos
  const end = offset + charCount(source)
  const controls: number[] = JSON.parse(doc.getControlTextPositions(section, paragraph))
  if (controls.some(at => at > offset && at < end) ||
      JSON.parse(doc.getFieldInfoAt(section, paragraph, offset)).inField ||
      JSON.parse(doc.getFieldInfoAt(section, paragraph, end - 1)).inField) {
    throw new Error(`${positionLabel(pos)} — 명령이 필드 또는 문서 개체와 겹칩니다.`)
  }
}

function apply(doc: HwpDocument, plan: ReturnType<typeof compileBody>) {
  const { edits, marker, references } = plan
  for (const edit of edits) checkRange(doc, edit)
  checkRange(doc, marker)
  doc.beginBatch()
  try {
    // Finish all inline edits before inserting paragraphs, including in appendices.
    for (const { section, paragraph, offset, source, replacement } of edits.toReversed()) {
      doc.replaceText(section, paragraph, offset, charCount(source), replacement)
    }
    const { section, paragraph, source } = marker
    doc.replaceText(section, paragraph, 0, charCount(source), references[0])
    for (let i = 1; i < references.length; i++) {
      doc.insertParagraph(section, paragraph + i)
      doc.insertText(section, paragraph + i, 0, references[i])
    }
    // Apply styling last so newly inserted paragraphs cannot inherit it.
    for (const { index, start, end } of plan.journalRanges) {
      doc.applyCharFormat(section, paragraph + index, start, end, '{"italic":true}')
    }
  } finally {
    doc.endBatch()
  }
}

function exportChecked(doc: HwpDocument, plan: ReturnType<typeof compileBody>, format: string) {
  const { output, marker, journalRanges } = plan
  const exported = format === 'hwp' ? doc.exportHwpWithReport() : doc.exportHwpxWithReport()
  let bytes: Uint8Array
  try {
    const report = JSON.parse(exported.contentLoss())
    if (report.count !== 0) {
      throw new Error(`rhwp 저장 중 내용 손실이 감지됐습니다. ${JSON.stringify(report.losses)}`)
    }
    bytes = refreshPreview(exported.takeBytes(), format, output)
  } finally {
    exported.free()
  }
  const reopened = new HwpDocument(bytes)
  try {
    const actual = readBody(reopened)
    if (reopened.getSourceFormat() !== format || actual.length !== output.length) {
      throw new Error('저장 후 파일 형식 또는 구역 수가 달라졌습니다.')
    }
    for (const [s, paragraphs] of output.entries()) {
      if (actual[s].length !== paragraphs.length) throw new Error(`저장 후 ${s + 1}구역 문단 수가 달라졌습니다.`)
      for (const [p, text] of paragraphs.entries()) {
        if (text !== actual[s][p]) throw new Error(`저장 후 ${s + 1}구역 ${p + 1}문단 본문이 달라졌습니다.`)
      }
    }
    for (const { index, start, end } of journalRanges) {
      const paragraph = marker.paragraph + index
      for (const offset of [start, end - 1]) {
        if (!JSON.parse(reopened.getCharPropertiesAt(marker.section, paragraph, offset)).italic) {
          throw new Error(`저장 후 참고문헌 ${index + 1}번째 항목의 학술지명 기울임이 사라졌습니다.`)
        }
      }
    }
    return bytes
  } finally {
    reopened.free()
  }
}

export function compileHwp(bytes: Uint8Array, readBib: ReadBib, style: StyleChoice = 'numeric',
  options?: BibliographyOptions) {
  const doc = new HwpDocument(bytes)
  try {
    const format = doc.getSourceFormat()
    if (format !== 'hwp' && format !== 'hwpx') throw new Error('HWP 또는 HWPX 원고를 선택하세요.')
    checkScope(doc)
    const plan = compileBody(readBody(doc), readBib, style, options)
    apply(doc, plan)
    return { ...plan, format, bytes: exportChecked(doc, plan, format) }
  } finally {
    doc.free()
  }
}
