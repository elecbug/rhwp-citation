import { existsSync, linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compileText, outputName, utf8 } from './compiler.ts'
import { compileHwp } from './hwp.ts'
import { fileReader, initRhwp } from './node.ts'

const help = String.raw`사용법  npm run cite -- 원고.hwp [옵션]

본문에 \cite{키}, 참고문헌 위치에 \references{문헌.bib}를 한 문단으로 적으세요.
원고 폴더에서 .bib을 찾으며 기본 출력은 원고.compiled.hwp입니다.
HWP 5, HWPX, UTF-8 TXT를 지원합니다.

  -o, --output <파일>    중간본 경로 (원고와 같은 형식)
  -s, --style <양식>     numeric (기본) 또는 apa
      --bib <파일>       원고가 지정한 서지 파일 대신 사용할 로컬 .bib
      --check            컴파일 후 저장 없이 검증
      --stdout           일반 본문을 표준 출력에만 표시
  -f, --force            기존 중간본 교체
  -h, --help             도움말`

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
      bib: { type: 'string' },
      force: { type: 'boolean', short: 'f' },
      check: { type: 'boolean' },
      stdout: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(help)
  if (positionals.length !== 1) throw new Error(help)
  const { style, stdout, check } = values
  if (style !== 'numeric' && style !== 'apa') throw new Error('양식은 numeric 또는 apa를 선택하세요.')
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
  if (ext !== '.txt') initRhwp()
  const plan = ext === '.txt'
    ? compileText(utf8(input, draft), readBib, style)
    : compileHwp(input, readBib, style)
  if ('format' in plan && '.' + plan.format !== ext) throw new Error('입력 파일 형식과 확장자가 다릅니다.')
  if (stdout) return process.stdout.write(plan.output.map(s => s.join('\n')).join('\n\n'))
  if (!check) save(draft, output, plan.bytes, !!values.force)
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
