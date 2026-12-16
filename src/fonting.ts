import citeproc from 'citeproc'

export type FontProperties = Partial<Record<'italic' | 'bold' | 'underline' | 'superscript' | 'subscript', boolean>>
export type FontRun = { start: number, end: number, props: FontProperties }
export type FormattedText = { text: string, runs: FontRun[] }
export type OutputMode = 'text' | 'rhwp'

// Inherit citeproc's text punctuation, separators and quoting. Mark the exact
// spans decorated by CSL, including nested styles and their "normal" resets.
// Literal marker characters in user data are escaped before decoration.
const marker = '\uE000'
const properties: Record<string, FontProperties> = {
  i: { italic: true }, I: { italic: false },
  b: { bold: true }, B: { bold: false },
  u: { underline: true }, U: { underline: false },
  s: { superscript: true, subscript: false },
  d: { superscript: false, subscript: true },
  n: { superscript: false, subscript: false },
}

function decorate(code: string) {
  return (_state: unknown, value: string) => marker + code + value + marker + '/'
}

const formats = citeproc.Output.Formats
formats.rhwp = {
  ...formats.text,
  text_escape: (value: string) => (value || '').replaceAll(marker, marker + marker),
  '@font-style/italic': decorate('i'),
  '@font-style/oblique': decorate('i'),
  '@font-style/normal': decorate('I'),
  '@font-weight/bold': decorate('b'),
  '@font-weight/normal': decorate('B'),
  '@font-weight/light': decorate('B'),
  '@text-decoration/underline': decorate('u'),
  '@text-decoration/none': decorate('U'),
  '@vertical-align/sup': decorate('s'),
  '@vertical-align/sub': decorate('d'),
  '@vertical-align/baseline': decorate('n'),
}

export function formattedText(raw: string, mode: OutputMode): FormattedText {
  let value = raw.trim().replace(/[\r\n\t]+/gu, ' ')
  if (!value || value.includes('CSL STYLE ERROR')) {
    throw new Error('서지 정보를 조판할 수 없습니다. 문헌의 제목과 저자를 확인하세요.')
  }
  // citeproc handles <i>, <b>, <sup> and <sub>, but passes <u> through.
  if (/<u>.*<\/u>/iu.test(value)) {
    value = value.replace(/<\/?u>/giu, tag => mode === 'text' ? '' : marker + (tag[1] === '/' ? '/' : 'u'))
  }
  if (mode === 'text' || !value.includes(marker)) return { text: value, runs: [] }

  const stack: FontProperties[] = []
  const runs: FontRun[] = []
  const chars: string[] = []
  let start = 0
  let escaped = false
  const flush = () => {
    const props = stack.at(-1)
    if (props && start < chars.length) runs.push({ start, end: chars.length, props })
    start = chars.length
  }
  // Iteration by code point uses the same offsets as rhwp, including emoji.
  for (const char of value) {
    if (!escaped && char === marker) {
      escaped = true
      continue
    }
    if (!escaped || char === marker) {
      chars.push(char)
    } else {
      flush()
      if (char === '/' && stack.length) stack.pop()
      else if (Object.hasOwn(properties, char)) stack.push({ ...stack.at(-1), ...properties[char] })
      else throw new Error('인용 양식의 글자 서식 표기가 잘못되었습니다.')
    }
    escaped = false
  }
  if (escaped || stack.length) throw new Error('인용 양식의 글자 서식 범위가 닫히지 않았습니다.')
  return { text: chars.join(''), runs }
}
