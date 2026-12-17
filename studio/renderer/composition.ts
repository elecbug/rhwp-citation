import type { compileHwp } from '../../src/hwp.ts'
import type { settings } from './ui.ts'

export type Settings = ReturnType<typeof settings> & { name: string, bytes: Uint8Array, bib: string }
export type Plan = Pick<ReturnType<typeof compileHwp>, 'bytes' | 'edits' | 'marker' | 'referenceKeys'>
type Job = { input: Settings, resolve: (plan: Plan) => void, reject: (error: Error) => void }

// Leave the editor responsive during CSL processing and the HWP round trip.
// Only the most recent update is worth queueing behind an in-flight job.
let worker: Worker | undefined
let running: Job | undefined
let next: Job | undefined

function dispatch() {
  if (!next || running) return
  if (!worker) {
    worker = new Worker(new URL('./compile.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<Plan | { error: string }>) => {
      if ('error' in data) running?.reject(new Error(data.error))
      else running?.resolve(data)
      running = undefined
      dispatch()
    }
    worker.onerror = event => {
      worker?.terminate()
      worker = undefined
      running?.reject(new Error(event.message || '조판 모듈을 시작하지 못했습니다.'))
      running = undefined
      dispatch()
    }
  }
  running = next
  next = undefined
  // The original buffer still belongs to the editor. Transfer only results.
  worker.postMessage(running.input)
}

export function compose(input: Settings) {
  return new Promise<Plan>((resolve, reject) => {
    next?.reject(new Error('원고가 변경되었습니다.'))
    next = { input, resolve, reject }
    dispatch()
  })
}
