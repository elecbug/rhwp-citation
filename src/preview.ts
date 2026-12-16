import { unzipSync, zipSync } from 'fflate'
import { hasCommand } from './markers.ts'

const utf16 = new TextDecoder('utf-16le')

function excerpt(body: string[][]) {
  let text = ''
  for (const section of body) {
    for (const paragraph of section) {
      if (paragraph) text += paragraph.slice(0, 2000) + '\r\n'
      if (text.length >= 1000) return Array.from(text).slice(0, 1000).join('').toWellFormed()
    }
  }
  return text
}

// Only for freshly serialized @rhwp/core 0.9.2 output, never arbitrary input.
// src/serializer/mini_cfb.rs allocates directory, streams and mini streams
// contiguously. Keep the exact old allocation and all other streams unchanged.
function updateHwp(bytes: Uint8Array, body: string[][]) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (at: number) => data.getUint32(at, true)
  const sector = (id: number) => (id + 1) * 512
  const root = sector(u32(48))
  if (root !== 512 || data.getUint16(30, true) !== 9 || bytes[root + 66] !== 5) {
    throw new Error('rhwp의 HWP 저장 구조를 확인할 수 없습니다.')
  }

  // Traverse the root directory's sibling tree, excluding embedded objects.
  const pending = [u32(root + 76)]
  while (pending.length) {
    const id = pending.pop()!
    if (id === 0xffffffff) continue
    const dir = root + id * 128
    if (bytes[dir + 66] !== 2 || data.getUint16(dir + 64, true) !== 16 ||
        utf16.decode(bytes.subarray(dir, dir + 14)) !== 'PrvText') {
      pending.push(u32(dir + 68), u32(dir + 72))
      continue
    }
    const size = u32(dir + 120)
    if (!size) return
    const start = u32(dir + 116)
    const at = size < 4096 ? sector(u32(root + 116)) + start * 64 : sector(start)
    if (size % 2 || at + size > bytes.length) throw new Error('HWP 미리보기 크기가 잘못되었습니다.')
    if (!hasCommand(utf16.decode(bytes.subarray(at, at + size)))) return

    const preview = excerpt(body).slice(0, size / 2).toWellFormed().padEnd(size / 2)
    for (let i = 0; i < preview.length; i++) data.setUint16(at + i * 2, preview.charCodeAt(i), true)
    return
  }
}

// rhwp preserves an existing preview even after editing the body. A stale
// preview can expose the manuscript's BibTeX path in a file manager.
export function refreshPreview(bytes: Uint8Array, format: string, body: string[][]) {
  if (format === 'hwp') {
    updateHwp(bytes, body)
    return bytes
  }
  const name = 'Preview/PrvText.txt'
  const preview = unzipSync(bytes, { filter: file => file.name === name })[name]
  if (!preview || !hasCommand(new TextDecoder().decode(preview))) return bytes
  const files = unzipSync(bytes)
  files[name] = new TextEncoder().encode(excerpt(body))
  return zipSync({ ...files, mimetype: [files.mimetype, { level: 0 }] }, { mtime: new Date(1980, 0, 1) })
}
