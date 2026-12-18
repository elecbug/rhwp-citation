import { strict as assert } from 'node:assert'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, link, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { bibliographyPath, readFileBytes, referenceName, suggestedName, writeDocument } from '../studio/files.ts'
import { charCount, referencePath, scan } from '../src/markers.ts'
import { citationLabels, foldedAt } from '../studio/renderer/labels.ts'
import { connect, sameRevision } from '../studio/renderer/transport.ts'

test('편집용 번호는 서지 순서를 따르고 반복 키, 쪽 번호와 묶음의 원문을 구분한다', () => {
  const first = '\\cite{lee2026}'
  const page = '₩cite[14-15]{lee2026}'
  const group = '￦cite{김2025, lee2026}'
  const { citations } = scan([[first + page + group + first, '\\references{refs.bib}']])
  assert.deepEqual([...citationLabels(citations, ['김2025', 'lee2026'])], [
    [first, '[2]'], [page, '[2]'], [group, '[1+]'],
  ])
  assert.deepEqual([...citationLabels(citations, [])], [])
})

test('접은 인용은 본문 이동과 이모지 뒤에서도 하나씩 선택하고 일반 번호와 이스케이프는 건너뛴다', () => {
  const a = '\\cite{한글긴키}'
  const b = '₩cite[3]{lee}'
  const labels = new Map([[a, '[1]'], [b, '[2]']])
  const prefix = '추가 😀 [1] \\' + a + ' '
  const text = prefix + a + b + ' \\cite{작성중}'
  const start = charCount(prefix)
  const end = start + charCount(a)
  assert.deepEqual(foldedAt(text, start + 1, labels), { start, end, source: a })
  assert.equal(foldedAt(text, end, labels, -1)?.source, a)
  assert.equal(foldedAt(text, end, labels, 1)?.source, b)
  for (const offset of [6, start - 3, start, end, charCount(text) - 1])
    assert.equal(foldedAt(text, offset, labels), undefined)
})

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'rhwp-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const folder = join(dir, '원고')
  await mkdir(join(folder, 'refs'), { recursive: true })
  const draft = join(folder, '연구.hwp')
  const bib = join(folder, 'refs', '사례.bib')
  await writeFile(draft, 'original')
  await writeFile(bib, 'bib')
  return { dir, folder, draft, bib }
}

test('Studio는 원고 폴더의 상대 서지만 자동으로 읽는다', async t => {
  const { draft, bib, dir, folder } = await fixture(t)
  const marker = referencePath('  ₩references{refs￦사례.bib}  ')
  assert.equal(marker, 'refs￦사례.bib')
  assert.equal(referencePath('문장 \\references{a.bib}'), undefined)
  assert.equal(referencePath('\\references{문서.hwp}'), undefined)
  assert.equal(referenceName(draft, bib), 'refs/사례.bib')
  assert.equal(referenceName(undefined, bib), '사례.bib')
  const automatic = await bibliographyPath(draft, marker!)
  assert.equal(new TextDecoder().decode(await readFileBytes(automatic, true)), 'bib')
  await writeFile(join(dir, 'outside.bib'), 'other')
  await symlink(dir, join(folder, 'alias'), 'junction')
  for (const unsafe of ['../outside.bib', 'alias/outside.bib', '/etc/b.bib', 'C:\\refs\\q.bib',
    '\\\\server\\a.bib', 'https://example.com/a.bib', 'x:stream.bib', 'refs/a.hwp', bib]) {
    await assert.rejects(bibliographyPath(draft, unsafe), /직접 선택/)
  }
  await assert.rejects(readFileBytes(draft, true), /형식/)
})

test('조판본은 같은 파일과 별칭을 거부하고 같은 확장자의 별도 파일로 저장한다', async t => {
  const { folder, draft } = await fixture(t)
  const alias = join(folder, '다른이름.hwp')
  await link(draft, alias)
  const bytes = new TextEncoder().encode('compiled')
  for (const path of [draft, alias]) {
    await assert.rejects(writeDocument(path, bytes, 'compiled', 'hwp', draft), /다른 파일 이름/)
  }
  const output = join(folder, suggestedName('연구.hwp', 'compiled', 'hwp'))
  assert.equal(output, join(folder, '연구.compiled.hwp'))
  assert.equal(suggestedName('..\\연구.HWPX', 'source', 'hwpx'), '연구.hwpx')
  await assert.rejects(writeDocument(output, bytes, 'source', 'hwpx', draft), /확장자/)
  await writeDocument(output, bytes, 'compiled', 'hwp', draft)
  assert.equal(await readFile(output, 'utf8'), 'compiled')
  assert.equal(await readFile(draft, 'utf8'), 'original')
  await writeDocument(draft, new TextEncoder().encode('source'), 'source', 'hwp', draft)
  assert.equal(await readFile(draft, 'utf8'), 'source')
  assert.equal((await readdir(folder)).some(file => file.endsWith('.tmp')), false)
})

test('Studio가 원고 세대와 변경 번호를 모두 대조하고 실패한 전송의 잠금을 푼다', async () => {
  const revision = { documentEpoch: 2, changeSeq: 3 }
  assert.equal(sameRevision(revision, { ...revision, documentEpoch: 3 }), false)
  assert.equal(sameRevision(revision, { ...revision, changeSeq: 4 }), false)
  const host = {} as Window & { rhwpDesktopHost: {
    subscribe(cb: (msg: { method: string, id: number, params: Record<string, unknown> }) => void): void
    postMessage(reply: object): void
  } }
  Object.assign(globalThis, { window: host })
  try {
    const studio = connect({ event() {}, command: async () => 'cancelled' })
    const { rhwpDesktopHost } = host
    const methods: string[] = []
    const received: Buffer[] = []
    const state = { ...revision, fileName: '이전.hwp' }
    rhwpDesktopHost.subscribe(({ method, id, params }) => {
      methods.push(method)
      if (method === 'load.begin') assert.equal(params.fileName, '새로 열기.hwp')
      if (method === 'load.chunk') received.push(Buffer.from(params.bytes as string, 'base64'))
      const result = method === 'export' ? { ...revision, byteLength: 1 } :
        method === 'export.chunk' ? { bytes: 'AQ==' } : state
      rhwpDesktopHost.postMessage({ id, kind: 'response', ok: true, result })
    })
    const bytes = Buffer.alloc(768 * 1024 + 23, 255)
    await studio.load(bytes, '새로 열기.hwp', state)
    assert.deepEqual(Buffer.concat(received), bytes)
    assert.deepEqual(methods, ['load.begin', 'load.chunk', 'load.chunk', 'load.commit', 'release'])
    methods.length = 0
    await assert.rejects(studio.export('hwp', { ...revision, changeSeq: 2 }, async () => {}), /바뀌었/)
    assert.deepEqual(methods, ['export', 'release'])
    methods.length = 0
    await studio.export('hwp', revision, async bytes => {
      assert.equal(bytes[0], 1)
    })
    assert.deepEqual(methods, ['export', 'export.chunk', 'release'])
    methods.length = 0
    await assert.rejects(studio.export('hwp', revision, async () => { throw new Error('취소') }), /취소/)
    assert.deepEqual(methods, ['export', 'export.chunk', 'release'])
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
  }
})
