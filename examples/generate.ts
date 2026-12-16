import { readFileSync, writeFileSync } from 'node:fs'
import { HwpDocument } from '@rhwp/core'
import { initRhwp } from '../src/node.ts'

const name = process.argv[2] ?? 'paper'
if (!['paper', 'academic'].includes(name)) throw new Error('예제 이름은 paper 또는 academic입니다.')
initRhwp()
const doc = HwpDocument.createEmpty()
try {
  doc.createBlankDocument()
  const lines = readFileSync(new URL(`${name}.txt`, import.meta.url), 'utf8').trimEnd().split(/\r?\n/)
  for (const [p, line] of lines.entries()) {
    if (p > 0) doc.insertParagraph(0, p)
    if (line) doc.insertText(0, p, 0, line)
  }
  for (const [p, text] of lines.entries()) {
    const heading = /^\d+\. |^참고문헌$|^부록$/.test(text)
    if (p <= 1 || heading) {
      doc.applyCharFormat(0, p, 0, Array.from(text).length, JSON.stringify({
        fontSize: p === 0 ? 1750 : heading ? 1250 : 1000,
        bold: p !== 1,
      }))
      doc.applyParaFormat(0, p, JSON.stringify({ alignment: p <= 1 ? 'center' : 'left', keepWithNext: true }))
    }
    if (text.startsWith('\\references')) {
      doc.applyParaFormat(0, p, JSON.stringify({ indent: -3000, alignment: 'left' }))
    }
  }
  writeFileSync(new URL(`${name}.hwp`, import.meta.url), doc.exportHwp())
  writeFileSync(new URL(`${name}.hwpx`, import.meta.url), doc.exportHwpx())
} finally {
  doc.free()
}
