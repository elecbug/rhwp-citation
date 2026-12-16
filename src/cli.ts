import { existsSync, linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compileText, outputName, utf8 } from './compiler.ts'
import { compileHwp } from './hwp.ts'
import { fileReader, initRhwp } from './node.ts'
import { parseStyle, styleNames, styles } from './styles.ts'
import { bibtexWarnings, bstNames, classicBibtex } from './bibtex-cli.ts'

const help = String.raw`사용법  npm run cite -- 원고.hwp [옵션]

본문에 \cite{키}, 참고문헌 위치에 \references{문헌.bib}를 한 문단으로 적으세요.
원고 폴더에서 .bib을 찾으며 기본 출력은 원고.compiled.hwp입니다.
HWP 5, HWPX, UTF-8 TXT를 지원합니다.

  -o, --output <파일>    중간본 경로 (원고와 같은 형식)
  -s, --style <양식>     본문과 목록에 같은 양식 적용 (기본 numeric)
      --citation-style <양식>       본문 인용 양식만 지정
      --bibliography-style <양식>   참고문헌 목록 양식만 지정
      --fonting          선택한 양식의 본문·목록 글자 서식 적용 (HWP·HWPX)
      --compress-citations     연속된 인용번호 3개 이상을 범위로 표시
      --no-compress-citations  번호를 하나씩 표시 (기본은 양식 규칙)
      --strict-csl       note 등 누락된 서지 정보 자동 보완 끄기
      --bst <이름>       로컬 BibTeX로 숫자형 목록 작성 (${bstNames.join(', ')})
      --list-styles      지원 양식과 예시 보기
      --bib <파일>       원고가 지정한 서지 파일 대신 사용할 로컬 .bib
      --check            컴파일 후 저장 없이 검증
      --stdout           일반 본문을 표준 출력에만 표시
  -f, --force            기존 중간본 교체
  -h, --help             도움말

양식  ${styleNames.join(', ')}
예시  npm run cite -- 원고.hwp --style ieee
      npm run cite -- 원고.hwpx --style ieee --fonting --compress-citations
      npm run cite -- 원고.hwp --citation-style ieee --bibliography-style apa`

function save(draft: string, output: string, bytes: Uint8Array, force: boolean) {
  const src = statSync(draft)
  if (existsSync(output)) {
    const dest = statSync(output)
    if (src.dev === dest.dev && src.ino === dest.ino) throw new Error('초고는 덮어쓸 수 없습니다.')
    if (!force) throw new Error(`이미 있는 파일입니다. 다른 이름 또는 --force를 사용하세요. ${output}`)
    if (!dest.isFile()) throw new Error(`일반 파일이 아닙니다. ${output}`)
  }
  const temp = `${output}.${randomUUID()}.tmp`
  writeFileSync(temp, bytes, { flag: 'wx' })
  try {
    if (force) renameSync(temp, output)
    else linkSync(temp, output)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      output: { type: 'string', short: 'o' },
      style: { type: 'string', short: 's', default: 'numeric' },
      'citation-style': { type: 'string' },
      'bibliography-style': { type: 'string' },
      fonting: { type: 'boolean' },
      'compress-citations': { type: 'boolean' },
      'no-compress-citations': { type: 'boolean' },
      'strict-csl': { type: 'boolean' },
      bst: { type: 'string' },
      'list-styles': { type: 'boolean' },
      bib: { type: 'string' },
      force: { type: 'boolean', short: 'f' },
      check: { type: 'boolean' },
      stdout: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(help)
  if (values['list-styles']) {
    for (const name of styleNames) {
      const { label, example } = styles[name]
      console.log(`${name.padEnd(12)}${label}  ${example}`)
    }
    return
  }
  if (positionals.length !== 1) throw new Error(help)
  const { stdout, check } = values
  if (values.bst !== undefined && (values['strict-csl'] || values['bibliography-style'] !== undefined)) {
    throw new Error('--bst는 --strict-csl 또는 --bibliography-style과 동시에 사용할 수 없습니다.')
  }
  if (values['compress-citations'] && values['no-compress-citations']) {
    throw new Error('--compress-citations와 --no-compress-citations 중 하나만 지정하세요.')
  }
  const preset = parseStyle(values.style)
  const style = {
    citation: parseStyle(values['citation-style'] ?? preset),
    bibliography: parseStyle(values['bibliography-style'] ?? preset),
  }
  if ([stdout, check, values.output !== undefined].filter(Boolean).length > 1) {
    throw new Error('--stdout, --check, --output 중 하나만 지정하세요.')
  }
  const draft = resolve(positionals[0])
  const ext = extname(draft).toLowerCase()
  if (!['.hwp', '.hwpx', '.txt'].includes(ext)) throw new Error('HWP, HWPX, TXT 파일이 필요합니다.')
  const output = resolve(values.output ?? outputName(draft))
  if (extname(output).toLowerCase() !== ext) throw new Error('출력 확장자를 초고와 같게 지정하세요.')

  const input = readFileSync(draft)
  const readBib = fileReader(draft, values.bib)
  const options = {
    fonting: values.fonting && ext !== '.txt' && !stdout,
    compressCitations: values['no-compress-citations'] ? false : values['compress-citations'],
    strictCsl: values['strict-csl'],
    bibtex: values.bst !== undefined ? classicBibtex(values.bst) : undefined,
  }
  if (values.fonting && !options.fonting) {
    console.error('TXT와 --stdout은 일반 텍스트로 출력하므로 글자 서식이 표시되지 않습니다.')
  }
  if (options.compressCitations !== undefined && styles[style.citation].kind !== 'number') {
    console.error('연속 번호 압축은 번호형 본문 인용에만 적용됩니다.')
  }
  if (ext !== '.txt') initRhwp()
  const plan = ext === '.txt'
    ? compileText(utf8(input, draft), readBib, style, options)
    : compileHwp(input, readBib, style, options)
  if ('format' in plan && '.' + plan.format !== ext) throw new Error('입력 파일 형식과 확장자가 다릅니다.')
  if (values.bst) {
    for (const warning of bibtexWarnings(plan.referenceKeys, plan.library)) console.error(warning)
  }
  if (stdout) return process.stdout.write(plan.output.map(s => s.join('\n')).join('\n\n'))
  if (!check) save(draft, output, plan.bytes, !!values.force)
  const list = values.bst ? `BibTeX ${values.bst}.bst` : styles[style.bibliography].label
  console.log(`본문 ${styles[style.citation].label} · 목록 ${list}`)
  if (options.fonting) console.log(`양식 글자 서식 ${plan.fontRuns.length}구간 적용`)
  console.log(`인용 ${plan.edits.length}곳 · 참고문헌 ${plan.references.length}편 · ${values.bib ?? plan.marker.path}`)
  if (plan.unused.length) console.log(`미인용 ${plan.unused.length}편 제외`)
  console.log(check ? '검증 완료' : `중간본 저장 완료  ${output}`)
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
