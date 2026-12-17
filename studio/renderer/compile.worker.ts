import init from '@rhwp/core'
import { compileHwp } from '../../src/hwp.ts'
import { normalizePath } from '../../src/markers.ts'
import type { Settings } from './composition.ts'

const measure = new OffscreenCanvas(1, 1).getContext('2d')!
Object.assign(globalThis, {
  measureTextWidth(font: string, text: string) {
    measure.font = font
    return measure.measureText(text).width
  },
})
const ready = init()

self.onmessage = async ({ data }: MessageEvent<Settings>) => {
  try {
    await ready
    const { bytes, bib, name, styles, options } = data
    const plan = compileHwp(bytes, path => {
      if (normalizePath(path).split('/').at(-1)?.normalize() !== name.normalize())
        throw new Error(`원고에서 지정한 ${path} 파일을 선택하세요.`)
      return bib
    }, styles, options)
    const { bytes: output, edits, marker, referenceKeys } = plan
    self.postMessage({ bytes: output, edits, marker, referenceKeys }, { transfer: [output.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
