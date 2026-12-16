import { existsSync, linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compileText, outputName, utf8 } from './compiler.ts'
import { compileHwp } from './hwp.ts'
import { fileReader, initRhwp } from './node.ts'
import { parseStyle, styleNames, styles } from './styles.ts'

const help = String.raw`사용법  npm run cite -- 원고.hwp [옵션]

본문에 \cite{키}, 참고문헌 위치에 \references{문헌.bib}를 한 문단으로 적으세요.
원고 폴더에서 .bib을 찾으며 기본 출력은 원고.compiled.hwp입니다.
HWP 5, HWPX, UTF-8 TXT를 지원합니다.

  -o, --output <파일>    중간본 경로 (원고와 같은 형식)
  -s, --style <양식>     본문과 목록에 같은 양식 적용 (기본 numeric)
      --citation-style <양식>       본문 인용 양식만 지정
      --bibliography-style <양식>   참고문헌 목록 양식만 지정
      --italic-journal   참고문헌의 학술지명에 기울임 적용 (HWP·HWPX)
      --list-styles      지원 양식과 예시 보기
      --bib <파일>       원고가 지정한 서지 파일 대신 사용할 로컬 .bib
      --check            컴파일 후 저장 없이 검증
      --stdout           일반 본문을 표준 출력에만 표시
  -f, --force            기존 중간본 교체
  -h, --help             도움말

양식  ${styleNames.join(', ')}
예시  npm run cite -- 원고.hwp --style ieee
      npm run cite -- 원고.hwpx --style ieee --italic-journal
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
      'italic-journal': { type: 'boolean' },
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
  const italicJournal = values['italic-journal']
  if (italicJournal && (ext === '.txt' || stdout)) {
    console.error('TXT와 --stdout은 일반 텍스트로 출력하므로 학술지명 기울임이 표시되지 않습니다.')
  }
  if (ext !== '.txt') initRhwp()
  const plan = ext === '.txt'
    ? compileText(utf8(input, draft), readBib, style)
    : compileHwp(input, readBib, style, { italicJournal })
  if ('format' in plan && '.' + plan.format !== ext) throw new Error('입력 파일 형식과 확장자가 다릅니다.')
  if (stdout) return process.stdout.write(plan.output.map(s => s.join('\n')).join('\n\n'))
  if (!check) save(draft, output, plan.bytes, !!values.force)
  console.log(`본문 ${styles[style.citation].label} · 목록 ${styles[style.bibliography].label}`)
  if (italicJournal && 'format' in plan) console.log(`학술지명 기울임 ${plan.journalRanges.length}곳`)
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
