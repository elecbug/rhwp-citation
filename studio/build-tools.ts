import { spawn } from 'node:child_process'
import { closeSync, copyFileSync, linkSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'

// rhwp's distribution profile links the entire dependency graph in one LTO
// unit. Studio only ships the WASM module and builds it on users' machines.
export function engineProfile(env: NodeJS.ProcessEnv) {
  return {
    CARGO_PROFILE_RELEASE_LTO: env.CARGO_PROFILE_RELEASE_LTO || 'off',
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: env.CARGO_PROFILE_RELEASE_CODEGEN_UNITS || '64',
    CARGO_PROFILE_RELEASE_OPT_LEVEL: env.CARGO_PROFILE_RELEASE_OPT_LEVEL || '1',
  }
}

export function engineJobs(env: NodeJS.ProcessEnv, memory = totalmem()) {
  // Leave headroom for Windows, the linker and other open applications.
  const memoryLimit = Math.max(1, Math.floor(memory / (4 * 1024 ** 3)))
  const limit = String(Math.min(availableParallelism(), 4, memoryLimit))
  return {
    CARGO_BUILD_JOBS: env.CARGO_BUILD_JOBS || limit,
    RAYON_NUM_THREADS: env.RAYON_NUM_THREADS || limit,
  }
}

export async function runTool(label: string, file: string, args: string[],
  options: { cwd: string, env?: NodeJS.ProcessEnv }) {
  const started = performance.now()
  const elapsed = () => Math.floor((performance.now() - started) / 1000) + '초'
  console.log(`[Studio] ${label} 시작`)
  const child = spawn(file, args, { ...options, shell: false, stdio: 'inherit' })
  const timer = setInterval(() => {
    console.log(`[Studio] ${label} 진행 중 · ${elapsed()} 경과 · PID ${child.pid}`)
  }, 15_000)
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', error => reject(new Error(`${label} 실행 실패 · ${error.message}`, { cause: error })))
      child.once('close', (code, signal) => {
        if (code === 0) resolve()
        else reject(new Error(`${label} 실패 · ${signal ?? '종료 코드 ' + code} · ${elapsed()}`))
      })
    })
    console.log(`[Studio] ${label} 완료 · ${elapsed()}`)
  } finally {
    clearInterval(timer)
  }
}

type DownloadOptions = {
  signal: AbortSignal
  quiet: boolean
  getProgressCallback: (progress: { transferred: number, total: number | null }) => Promise<void>
}

// Limit inactivity only. A slow connection can keep downloading for as
// long as bytes are arriving, and a cached Electron needs no network at all.
export async function downloadElectron(download: (options: DownloadOptions) => Promise<string>) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120_000)
  let progress = '연결 대기'
  const status = setInterval(() => console.log('[Studio] Electron 다운로드 · ' + progress), 15_000)
  try {
    return await download({
      signal: controller.signal, quiet: true,
      async getProgressCallback({ transferred, total }) {
        timer.refresh()
        progress = Math.floor(transferred / 1048576) + ' MiB'
        if (total) progress += ' / ' + Math.ceil(total / 1048576) + ' MiB'
      },
    })
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Electron 다운로드가 120초 동안 진행되지 않았습니다. 네트워크를 확인하고 다시 실행하세요.', { cause: error })
    throw error
  } finally {
    clearTimeout(timer)
    clearInterval(status)
  }
}

// Electron's executable alone exceeds 200 MiB. Compress in small chunks and
// publish only a complete archive, even when replacing a previous build.
export function writeZip(path: string, files: Record<string, Uint8Array>, alias: string) {
  const temp = path + '.' + process.pid + '.part'
  const total = Object.values(files).reduce((sum, file) => sum + file.length, 0)
  const chunk = 1024 * 1024
  let written = 0, next = 10
  console.log('[Studio] Windows ZIP 압축 시작')
  const fd = openSync(temp, 'wx')
  try {
    try {
      const zip = new Zip((error, data) => {
        if (error) throw error
        writeFileSync(fd, data)
      })
      for (const [name, bytes] of Object.entries(files)) {
        const entry = /\.(woff2|png)$/i.test(name) ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 5 })
        zip.add(entry)
        for (let i = 0; i < bytes.length; i += chunk) {
          const part = bytes.subarray(i, i + chunk)
          entry.push(part)
          written += part.length
          const percent = Math.floor(written * 100 / total)
          if (percent >= next && percent < 100) {
            console.log(`[Studio] Windows ZIP 압축 중 · ${percent}%`)
            next = (Math.floor(percent / 10) + 1) * 10
          }
        }
        entry.push(new Uint8Array(), true)
      }
      zip.end()
    } finally {
      closeSync(fd)
    }
    renameSync(temp, path)
    // Keep the original download name without duplicating a 200 MiB file
    // on NTFS. File systems without hard links get a separate copy.
    try {
      linkSync(path, temp)
    } catch {
      copyFileSync(path, temp)
    }
    renameSync(temp, alias)
  } finally {
    rmSync(temp, { force: true })
  }
}
