import { readFileSync } from 'node:fs'

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

export const ieee = read('ieee.csl')
export const mla = read('modern-language-association.csl')
export const chicago = read('chicago-author-date.csl')
