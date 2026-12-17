import type { Format } from '../bridge.ts'

type Revision = { documentEpoch: number, changeSeq: number }
export type State = Revision & {
  dirty: boolean, hasDocument: boolean, canNativeSave: boolean, fileName: string, format: Format | null
}
export type CommandResult = 'completed' | 'saved' | 'cancelled' | 'failed'
type Message = { kind: 'event', event: 'ready' | 'changed' | 'failed', value: State } |
  { kind: 'response', id: number, ok: boolean, error?: string, result: unknown } |
  { kind: 'command', id: number, command: 'open' | 'save' | 'saveAs', format?: Format }

export function sameRevision(a: Revision, b: Revision) {
  return a.documentEpoch === b.documentEpoch && a.changeSeq === b.changeSeq
}

// rhwp-studio/DESKTOP_HOST.md, protocol v1. Studio owns the editor and its
// recovery history. Never send "saved" when only the compiled copy was written.
const chunk = 768 * 1024
type Pending = { resolve: (value: unknown) => void, reject: (error: Error) => void }
export function connect(handlers: {
  event: (name: 'ready' | 'changed' | 'failed', state: State) => void
  command: (command: 'open' | 'save' | 'saveAs', format?: Format) => Promise<CommandResult>
}) {
  const pending = new Map<number, Pending>()
  let sequence = 0
  let receive: ((message: object) => void) | undefined
  function send(message: object) {
    if (!receive) throw new Error('편집기가 아직 준비되지 않았습니다.')
    receive({ version: 1, ...message })
  }
  const transport = {
    version: 1,
    subscribe(listener: (message: object) => void) {
      receive = listener
      return () => { receive = undefined }
    },
    postMessage(message: Message) {
      if (message.kind === 'event') handlers.event(message.event, message.value)
      if (message.kind === 'command') {
        const reply = (result: CommandResult) => send({ kind: 'commandResult', ok: true, id: message.id, result })
        handlers.command(message.command, message.format).then(reply, () => reply('failed'))
      }
      if (message.kind === 'response') {
        const task = pending.get(message.id)
        pending.delete(message.id)
        if (message.ok) task?.resolve(message.result)
        else task?.reject(new Error(message.error))
      }
    },
  }
  Object.assign(window, { rhwpDesktopHost: transport })
  function request<T = void>(method: string, params: object = {}) {
    return new Promise<T>((resolve, reject) => {
      const id = ++sequence
      pending.set(id, { resolve: resolve as Pending['resolve'], reject })
      send({ kind: 'request', method, params, id })
    })
  }
  return {
    state: () => request<State>('state'),
    discard: (revision: Revision) => request<State>('discard', revision),
    async load(bytes: Uint8Array, fileName: string, revision: Revision) {
      await request('load.begin', { ...revision, fileName, byteLength: bytes.length })
      try {
        for (let offset = 0; offset < bytes.length; offset += chunk) {
          const part = bytes.subarray(offset, offset + chunk)
          let binary = ''
          for (let i = 0; i < part.length; i += 8192)
            binary += String.fromCharCode(...part.subarray(i, i + 8192))
          await request('load.chunk', { offset, bytes: btoa(binary) })
        }
        return await request<State>('load.commit')
      } finally {
        await request('release')
      }
    },
    async export<T>(format: Format, expected: Revision,
      use: (bytes: Uint8Array, saved: (name: string) => Promise<State>) => Promise<T>) {
      const info = await request<Revision & { byteLength: number }>('export', { format })
      try {
        if (!sameRevision(info, expected)) throw new Error('원고가 바뀌었습니다. 다시 시도하세요.')
        const bytes = new Uint8Array(info.byteLength)
        for (let offset = 0; offset < bytes.length; offset += chunk) {
          const count = Math.min(chunk, bytes.length - offset)
          const result = await request<{ bytes: string }>('export.chunk', { offset, count })
          const binary = atob(result.bytes)
          if (binary.length !== count) throw new Error('원고 전송이 완료되지 않았습니다.')
          for (let i = 0; i < count; i++) bytes[offset + i] = binary.charCodeAt(i)
        }
        return await use(bytes, fileName => request<State>('saved', { ...info, fileName }))
      } finally {
        await request('release')
      }
    },
  }
}
