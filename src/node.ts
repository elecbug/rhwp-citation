import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { initSync } from '@rhwp/core'
import { utf8 } from './compiler.ts'
import { normalizePath } from './markers.ts'

export function initRhwp() {
  const context = createCanvas(1, 1).getContext('2d')
  Object.assign(globalThis, {
    measureTextWidth(font: string, text: string) {
      context.font = font
      return context.measureText(text).width
    },
  })
  initSync({ module: readFileSync(new URL(import.meta.resolve('@rhwp/core/rhwp_bg.wasm'))) })
}

// A document can request a local .bib beside it or in a subdirectory.
// Other locations must come from the caller, never a URL embedded in a document.
export function fileReader(draft: string, override?: string) {
  const root = realpathSync(dirname(draft))
  return (path: string) => {
    const local = normalizePath(path)
    const outside = (file: string) => {
      const rel = relative(root, file)
      return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)
    }
    const candidate = override ? resolve(override) : resolve(root, local)
    const denied = `원고 폴더 밖의 .bib은 --bib 옵션으로 직접 지정하세요. ${path}`
    if (!override && (outside(candidate) || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(local))) {
      throw new Error(denied)
    }
    let file: string
    try {
      file = realpathSync(candidate)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`.bib 파일을 찾을 수 없습니다. ${candidate}`)
      }
      throw error
    }
    if (!override && outside(file)) throw new Error(denied)
    if (!/\.bib$/i.test(file) || !statSync(file).isFile()) throw new Error(`.bib 파일이 필요합니다. ${file}`)
    return utf8(readFileSync(file), file)
  }
}
