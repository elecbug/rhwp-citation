export const styles = {
  numeric: { label: '숫자형', example: '[1, 2]', kind: 'number', csl: 'vancouver' },
  ieee: { label: 'IEEE', example: '[1], [2]', kind: 'number', csl: 'ieee' },
  vancouver: { label: 'Vancouver', example: '(1,2)', kind: 'number', csl: 'vancouver' },
  apa: { label: 'APA 7', example: '(Lee, 2025)', kind: 'author-date', csl: 'apa' },
  chicago: { label: 'Chicago 18', example: '(Lee 2025)', kind: 'author-date', csl: 'chicago' },
  harvard: { label: 'Harvard', example: '(Lee, 2025)', kind: 'author-date', csl: 'harvard1' },
  mla: { label: 'MLA 9', example: '(Lee 42)', kind: 'author', csl: 'mla' },
} as const

export type Style = keyof typeof styles
export type StylePair = { citation: Style, bibliography: Style }
export type StyleChoice = Style | StylePair
export const styleNames = Object.keys(styles) as Style[]

export function usesNumbering({ citation, bibliography }: StylePair) {
  return styles[citation].kind === 'number' || styles[bibliography].kind === 'number'
}

export function parseStyle(value: string): Style {
  const name = value.trim().toLowerCase()
  if (Object.hasOwn(styles, name)) return name as Style
  throw new Error(`지원하지 않는 양식 '${value}'입니다. 다음 중 하나를 선택하세요. ${styleNames.join(', ')}`)
}

export function selectStyles(choice: StyleChoice): StylePair {
  if (typeof choice === 'string') {
    const style = parseStyle(choice)
    return { citation: style, bibliography: style }
  }
  return { citation: parseStyle(choice.citation), bibliography: parseStyle(choice.bibliography) }
}
