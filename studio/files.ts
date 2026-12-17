import { randomUUID } from 'node:crypto'
import { lstat, open, realpath, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { normalizePath } from '../src/markers.ts'
import type { Format, SaveKind } from './bridge.ts'

export const MAX_DOCUMENT = 128 * 1024 * 1024
const MAX_BIB = 16 * 1024 * 1024

function inside(folder: string, path: string) {
  const part = relative(folder, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

export async function bibliographyPath(draft: string, marker: string) {
  const name = normalizePath(marker)
  const denied = new Error('원고 폴더 밖의 서지는 ‘서지 열기’에서 직접 선택하세요.')
  if (!/\.bib$/i.test(name) || /[:\x00-\x1f]/u.test(name) || name.startsWith('/') ||
      name.split('/').some(part => part === '..' || /[. ]$/.test(part) && part !== '.')) throw denied
  const folder = await realpath(dirname(draft))
  const file = resolve(folder, name)
  if (!inside(folder, file)) throw denied
  const actual = await realpath(file)
  if (!inside(folder, actual) || !/\.bib$/i.test(actual)) throw denied
  return actual
}

export function referenceName(draft: string | undefined, bib: string) {
  const name = draft && inside(dirname(draft), bib) ? relative(dirname(draft), bib) : basename(bib)
  return normalizePath(name)
}

export async function readFileBytes(path: string, bib = false) {
  if (!(bib ? /\.bib$/i : /\.hwpx?$/i).test(path)) throw new Error('지원하지 않는 파일 형식입니다.')
  if (!(await stat(path)).isFile()) throw new Error('일반 파일을 선택하세요.')
  const handle = await open(path, 'r')
  try {
    const info = await handle.stat()
    const limit = bib ? MAX_BIB : MAX_DOCUMENT
    if (!info.isFile() || !info.size || info.size > limit) {
      throw new Error(`빈 파일이거나 ${limit / 1048576} MiB를 넘는 파일입니다.`)
    }
    return new Uint8Array(await handle.readFile())
  } finally {
    await handle.close()
  }
}

export function suggestedName(name: string, kind: SaveKind, format: Format) {
  if (format !== 'hwp' && format !== 'hwpx') throw new Error('형식이 올바르지 않습니다.')
  if (kind !== 'compiled' && kind !== 'source') throw new Error('저장 종류를 확인하세요.')
  const stem = basename(normalizePath(name)).replace(/\.hwpx?$/i, '').replace(/[:*?"<>|\x00-\x1f]/gu, '').trim()
  return (stem || '새 문서') + (kind === 'compiled' ? '.compiled.' : '.') + format
}

async function optionalStat(path: string) {
  try {
    return await lstat(path, { bigint: true })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

// An explicit save dialog is required for both buttons. Keep the original
// intact even if the output directory is an alias for the source directory.
export async function writeDocument(path: string, bytes: Uint8Array, kind: SaveKind,
  format: Format, source?: string) {
  if (extname(path).toLowerCase() !== '.' + format) throw new Error(`.${format} 확장자로 저장하세요.`)
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_DOCUMENT)
    throw new Error('저장할 원고의 크기를 확인하세요.')
  const dest = join(await realpath(dirname(path)), basename(path))
  const previous = await optionalStat(dest)
  if (previous && !previous.isFile()) throw new Error('일반 파일만 저장할 수 있습니다.')
  if (source && kind === 'compiled') {
    const original = await optionalStat(source)
    if (relative(source, dest) === '' ||
        (previous && original && original.dev === previous.dev && original.ino === previous.ino)) {
      throw new Error('조판본은 원본과 다른 파일 이름으로 저장하세요.')
    }
  }
  const tmp = join(dirname(dest), '.rhwp-' + randomUUID() + '.tmp')
  const file = await open(tmp, 'wx', previous ? Number(previous.mode & 0o777n) : 0o600)
  try {
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    const now = await optionalStat(dest)
    if (now?.ino !== previous?.ino || now?.mtimeNs !== previous?.mtimeNs)
      throw new Error('저장하는 동안 대상 파일이 바뀌었습니다. 다른 이름으로 저장하세요.')
    await rename(tmp, dest)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}
