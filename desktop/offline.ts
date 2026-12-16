// Citation.js imports sync-fetch for its URL-based input types. The picker
// accepts local BibTeX text only. Keep the HTTP client out of the executable.
export default function offline(): never {
  throw new Error('로컬 .bib 파일만 열 수 있습니다.')
}
