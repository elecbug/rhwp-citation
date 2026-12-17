import { createHash } from 'node:crypto'
import {
  createReadStream, createWriteStream, existsSync, mkdirSync,
  mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { get } from 'node:https'
import { basename, dirname, resolve, sep } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Unzip, UnzipInflate } from 'fflate'
import { extract } from 'tar'
import xz from 'xz-decompress'

async function checksum(file: string) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

// GitHub release assets redirect to a signed HTTPS URL.
async function openArchive(url: string): Promise<Readable> {
  let next = new URL(url)
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = get(next, resolve)
      request.on('error', reject)
      request.setTimeout(60_000, () => request.destroy(new Error(`다운로드 시간 초과  ${url}`)))
    })
    if (response.statusCode === 200) return response
    response.resume()
    if (!response.headers.location || ![301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
      throw new Error(`다운로드 실패 (HTTP ${response.statusCode})  ${url}`)
    }
    next = new URL(response.headers.location, next)
  }
  throw new Error(`리디렉션 횟수 초과  ${url}`)
}

// Always check a cached archive as well. Never unpack a partial download.
export async function download(url: string, sha256: string, file: string, open = openArchive) {
  if (existsSync(file) && await checksum(file) === sha256) return
  console.log(`다운로드 중  ${url}`)
  const temp = mkdtempSync(resolve(dirname(file), '.download-'))
  try {
    const part = resolve(temp, basename(file))
    await pipeline(await open(url), createWriteStream(part))
    if (await checksum(part) !== sha256) throw new Error(`SHA-256 불일치  ${url}`)
    renameSync(part, file)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// The Windows distribution expands to over 1 GiB. Process one chunk at a time.
async function unzip(file: string, cwd: string) {
  const zip = new Unzip(entry => {
    const path = resolve(cwd, entry.name)
    if (!path.startsWith(resolve(cwd) + sep)) throw new Error(`잘못된 ZIP 경로  ${entry.name}`)
    if (entry.name.endsWith('/')) return
    mkdirSync(dirname(path), { recursive: true })
    let first = true
    entry.ondata = (error, data) => {
      if (error) throw error
      writeFileSync(path, data, { flag: first ? 'wx' : 'a' })
      first = false
    }
    entry.start()
  })
  zip.register(UnzipInflate)
  for await (const chunk of createReadStream(file)) zip.push(chunk)
  zip.push(new Uint8Array(), true)
}

export async function unpack(file: string, cwd: string) {
  if (file.endsWith('.zip')) return unzip(file, cwd)
  if (file.endsWith('.tar.xz')) {
    // QuickJS is small. Consume the whole XZ stream including its footer.
    const stream = new xz.XzReadableStream(new Blob([readFileSync(file)]).stream())
    const input = await new Response(stream).arrayBuffer()
    return extract({ input, cwd, strict: true })
  }
  return extract({ file, cwd, strict: true })
}
