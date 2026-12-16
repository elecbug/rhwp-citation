// Opt-in integration test. Only use trusted bibliographies with a TeX engine.
// The CLI itself never runs LuaLaTeX or Biber.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { bstNames } from '../../src/bibtex-cli.ts'

export function normalize(text: string) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim()
    .replace(/[ﬀﬁﬂﬃﬄ]/gu, char => char.normalize('NFKC'))
}

function paper(style: string, biber: boolean) {
  // Keep each reference on one line. Reject extraction if the number of
  // items disagrees with the auxiliary file, even for unnumbered styles.
  const packages = []
  if (biber) {
    packages.push('\\usepackage{csquotes}', style === 'chicago'
      ? '\\usepackage[authordate,backend=biber]{biblatex-chicago}'
      : `\\usepackage[backend=biber,style=${style}]{biblatex}`,
    '\\addbibresource{refs.bib}', '\\AtEveryBibitem{\\typeout{RHWPKEY:\\thefield{entrykey}}}')
    if (style === 'chicago') packages.push('\\usepackage[hidelinks]{hyperref}')
  }
  if (style === 'agsm') {
    packages.push('\\usepackage{harvard}', '\\renewcommand{\\harvardurl}[1]{\\textbf{URL:} \\url{#1}}')
  }
  const list = biber ? '\\printbibliography[heading=none]' : `\\bibliographystyle{${style}}\\bibliography{refs}`
  return String.raw`\documentclass{article}
\usepackage[paperwidth=900mm,paperheight=520mm,margin=14mm]{geometry}
\usepackage[american]{babel}
\usepackage{fontspec,luatexko,url}
\setmainhangulfont[ItalicFont={Noto Serif CJK KR}, ItalicFeatures={FakeSlant=0.20}]{Noto Serif CJK KR}
\pagestyle{empty}
${packages.join('\n')}
\begin{document}
\renewcommand{\refname}{}
\raggedright
\nocite{*}
${list}
\end{document}
`
}

// Poppler cannot distinguish simulated slant on Hangul. Test the sequence of
// emphasized Latin letters and digits, leaving the full text to pdftotext.
export function letters(s: string) {
  return s.normalize('NFKC').replace(/[^\p{Script=Latin}\d]+/gu, '')
}

function typography(xml: string, count: number) {
  const rows = xml.split(/<text [^>]*>\[\d+\]/u).slice(1)
  assert.equal(rows.length, count, 'PDF에서 숫자형 문헌의 글자 서식 범위를 구분할 수 없습니다.')
  return rows.map(row => {
    function styled(tag: 'i' | 'b') {
      const values = row.matchAll(new RegExp(`<${tag}>(.*?)</${tag}>`, 'gu'))
      return letters([...values].map(m => m[1]).join('').replace(/<[^>]+>|&[^;]+;/gu, ''))
    }
    return { italic: styled('i'), bold: styled('b') }
  })
}

export function renderLatex(base: string, out: string, bib: string, style: string, keys: string[]) {
  const dir = join(base, style)
  mkdirSync(dir)
  const biber = ['apa', 'chicago', 'mla'].includes(style)
  const numbered = bstNames.includes(style)
  const read = (file: string) => readFileSync(join(dir, file), 'utf8')
  function run(program: string, ...args: string[]) {
    const r = spawnSync(program, args, {
      cwd: dir, timeout: 180_000, windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, openin_any: 'p', openout_any: 'p', max_print_line: '8192' },
    })
    if (r.error) throw r.error
    if (r.status !== 0) throw new Error(`${style} · ${program} 실패\n${r.stdout.slice(-2500)}\n${r.stderr.slice(-500)}`)
    return r.stdout
  }

  writeFileSync(join(dir, 'refs.bib'), bib)
  writeFileSync(join(dir, 'paper.tex'), paper(style, biber))
  const latex = () => run('lualatex', '--no-shell-escape', '--halt-on-error', '--interaction=nonstopmode', 'paper.tex')
  latex()
  if (biber) run('biber', 'paper')
  else run('bibtex', `-min-crossrefs=${keys.length + 1}`, 'paper')
  latex()
  latex()
  const warnings = read('paper.blg').split(/\r?\n/u).filter(line => /^Warning--|\bWARN - /u.test(line))
  const aux = read(biber ? 'paper.log' : 'paper.aux')
  const labels = biber ? /^RHWPKEY:(.+)/gmu : /^\\(?:bibcite|harvardcite)\{([^}]+)\}/gmu
  const order = [...aux.matchAll(labels)].map(match => match[1].trim().normalize('NFC'))
  assert.deepEqual(order.toSorted(), keys.toSorted(), `${style} 키 누락 또는 중복`)
  const raw = run('pdftotext', '-raw', '-nopgbrk', '-enc', 'UTF-8', 'paper.pdf', '-')
  // The logo and superscript punctuation can occupy multiple baselines.
  // A Chicago repeated-author rule can be followed by ". 2025" on a new
  // line. Only numbered lists have explicit boundaries that allow us to
  // rejoin punctuation followed by more text, such as a Vancouver URL.
  const splitPunctuation = numbered ? /\n(?=[\].,])/gu : /\n(?=[\].,]+$)/gmu
  let text = raw.trim().replace(/\r\n/g, '\n').replace(/L\nA\nTEX/gu, 'LaTeX').replace(splitPunctuation, '')
  if (style === 'agsm') text = text.replace(/\nURL: /gu, ' URL: ')
  const lines = text.split(numbered ? /(?=^\[\d+\] )/mu : /\n/u).map(normalize)
  assert.equal(lines.length, order.length, `${style} PDF의 문헌 경계를 확인하세요.`)
  if (numbered) lines.forEach((line, i) => assert.ok(line.startsWith(`[${i + 1}] `)))
  const fonts = numbered
    ? typography(run('pdftohtml', '-xml', '-stdout', '-i', '-hidden', 'paper.pdf'), order.length)
    : []
  copyFileSync(join(dir, 'paper.pdf'), join(out, style + '.pdf'))
  const entries = new Map(order.map((key, i) => [key, { text: lines[i], position: i + 1, fonts: fonts[i] }]))
  return { style, entries, warnings }
}
