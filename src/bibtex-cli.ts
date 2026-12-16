import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseTexFragments, type Reference } from './bibtex.ts'
import { renderFragments } from './supplements.ts'
import type { OutputMode } from './fonting.ts'
import { validKey } from './markers.ts'

export const bstNames = ['plain', 'unsrt', 'abbrv', 'ieeetr', 'IEEEtran', 'vancouver']

// A valid BibLaTeX chapter can silently lose its parent title in a classic
// BibTeX style. Preserve the actual .bst output and report the source key.
export function bibtexWarnings(keys: string[], library: Map<string, Reference>) {
  const warnings: string[] = []
  for (const key of keys) {
    const item = library.get(key)
    if (item?.bibtexType === 'inbook' && item.title && item['container-title'] &&
        item.title !== item['container-title']) {
      warnings.push(`서지 확인  ${key} — @inbook의 booktitle이 생략될 수 있습니다. 장 제목과 수록 도서명이 다르면 @incollection을 확인하세요.`)
    }
  }
  return warnings
}

// These numeric styles emit \bibitem{key} in final list order.
export function readBbl(bbl: string, keys: string[], mode: OutputMode) {
  const env = /\\begin\{thebibliography\}\{[^}]*\}([\s\S]*?)\\end\{thebibliography\}/u.exec(bbl)
  if (!env) throw new Error('BibTeX 결과에 thebibliography 목록이 없습니다.')
  const entries = env[1].split(/^\s*\\bibitem\{/mu).slice(1)
  const ids: string[] = []
  const bodies = entries.map(entry => {
    const end = entry.indexOf('}')
    if (end < 1) throw new Error('BibTeX 결과의 문헌 키가 잘못되었습니다.')
    ids.push(entry.slice(0, end).normalize('NFC'))
    return entry.slice(end + 1)
      .replace(/\\(?:newblock|BIBentry(?:ALT|STD)interwordspacing)\b/gu, ' ')
      .replace(/\\(?:BIBforeignlanguage|bibinfo)\{[^{}]*\}(?=\{)/gu, '')
      .replace(/\\hskip\s*[\d.]+em(?:\s+(?:plus|minus)\s+[\d.]+em)*\s*\\relax\b/gu, ' ')
      .trim().replace(/\s+/gu, ' ')
  })
  const found = new Set(ids)
  if (ids.length !== keys.length || found.size !== keys.length || keys.some(key => !found.has(key.normalize('NFC')))) {
    throw new Error('BibTeX 결과와 초고에서 인용한 문헌 키가 일치하지 않습니다.')
  }
  // If a parent entry is itself cited, classic BibTeX may emit a citation
  // to it inside the child's \bibitem. LaTeX resolves this on the next pass.
  const numbers = new Map(ids.map((id, i) => [id, i + 1]))
  const resolved = bodies.map(body => body.replace(/\\cite\s*\{([^{}]+)\}/gu, (_, group: string) => {
    const labels = group.split(',').map(key => {
      const number = numbers.get(key.trim().normalize('NFC'))
      if (!number) throw new Error(`BibTeX 목록의 교차 인용을 찾을 수 없습니다. ${key}`)
      return number
    })
    return `[${labels.join(', ')}]`
  }))
  const fragments = parseTexFragments(resolved).map((text, i) => {
    if (!text) throw new Error(`BibTeX 결과에 내용이 없는 문헌이 있습니다. ${ids[i]}`)
    return `[${i + 1}] ${text}`
  })
  const formatted = renderFragments(fragments, mode)
  return new Map(ids.map((id, i) => [id, formatted[i]]))
}

export function classicBibtex(requested: string) {
  const style = bstNames.find(name => name.toLowerCase() === requested.toLowerCase())
  if (!style) throw new Error(`--bst 양식은 ${bstNames.join(', ')} 중 하나를 지정하세요.`)
  return (bib: string, keys: string[], mode: OutputMode) => {
    if (!keys.every(validKey)) throw new Error('BibTeX에서 사용할 수 없는 문헌 키가 있습니다.')
    const dir = mkdtempSync(join(tmpdir(), 'rhwp-bibtex-'))
    try {
      const aux = ['\\relax', ...keys.map(key => `\\citation{${key}}`), `\\bibstyle{${style}}`, '\\bibdata{refs}']
      writeFileSync(join(dir, 'paper.aux'), aux.join('\n') + '\n')
      writeFileSync(join(dir, 'refs.bib'), bib)
      // A manuscript cannot supply a command, file path or style program.
      // Never run LaTeX. Only read the .bbl produced by the local BibTeX process.
      const result = spawnSync('bibtex', [`-min-crossrefs=${keys.length + 1}`, 'paper.aux'], {
        cwd: dir, encoding: 'utf8', timeout: 30_000, windowsHide: true,
        env: { ...process.env, BIBINPUTS: '.', openin_any: 'p', openout_any: 'p' },
      })
      if (result.error) {
        if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error('--bst를 사용하려면 PATH에 bibtex가 필요합니다. 기본 --style 양식은 설치 없이 사용할 수 있습니다.')
        }
        throw result.error
      }
      if (result.status !== 0) throw new Error(`BibTeX 실행 실패\n${result.stdout}${result.stderr}`.trim())
      if (/^Warning--/m.test(result.stdout)) console.error(result.stdout.trim())
      return readBbl(readFileSync(join(dir, 'paper.bbl'), 'utf8'), keys, mode)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
