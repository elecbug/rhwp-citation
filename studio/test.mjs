import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron } from 'playwright-core'
import { HwpDocument } from '@rhwp/core'
import { initRhwp } from '../src/node.ts'
import { compileHwp, readBody } from '../src/hwp.ts'
import { testLayout } from './test-layout.mjs'
import { checkPanes } from './test-editor.mjs'
import { engineId, version } from './engine.mjs'

const examples = join(import.meta.dirname, '../examples')
function body(path) {
  const doc = new HwpDocument(readFileSync(path))
  try {
    return readBody(doc)
  } finally {
    doc.free()
  }
}

// Drive the production bundle. Only OS file dialogs are replaced. The window,
// Studio, workers, IPC, filesystem, and round-trip checks are all real.
export async function testApp(executablePath, directory) {
  initRhwp()
  const dir = mkdtempSync(join(tmpdir(), 'rhwp-citation-studio-'))
  const source = join(dir, '원고.hwp')
  const output = join(dir, '원고.compiled.hwp')
  const root = join(dir, 'refs')
  mkdirSync(root)
  for (const name of ['paper.bib', 'academic.bib']) copyFileSync(join(examples, 'refs', name), join(root, name))
  const logs = []
  let app
  try {
    app = await _electron.launch({
      executablePath, args: ['--user-data-dir=' + join(dir, 'profile'), '--disable-gpu', directory],
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => logs.push(error.message))
    const select = (method, path) => app.evaluate(({ dialog }, { method, path }) => {
      if (method === 'open') dialog.showOpenDialog = async () => ({ canceled: !path, filePaths: path ? [path] : [] })
      if (method === 'save') dialog.showSaveDialog = async () => ({ canceled: !path, filePath: path })
      if (method === 'confirm') dialog.showMessageBox = async () => ({ response: path })
    }, { method, path })
    const click = selector => page.locator(selector).first().click()
    const idle = () => page.waitForFunction(() => !document.querySelector('#cit-save')?.disabled)
    const ready = (text = '') => page.waitForFunction(text =>
      document.querySelector('#cit-output')?.disabled === false && document.getElementById('cit-state')?.textContent.includes(text) &&
      (document.getElementById('cit-stage').dataset.view === 'edit' || document.querySelector('#cit-pages canvas')?.width > 0), text)
    const dirty = () => page.locator('#cit-dirty').isVisible()
    const save = async (id, path) => {
      await select('save', path)
      await click('#cit-' + id)
      await idle()
    }
    const watchKey = (index, key) => page.waitForFunction(({ index, key }) =>
      !document.querySelector('#cit-output').disabled && document.querySelectorAll('#cit-pages button')[index]?.title.includes(key),
      { index, key })
    const add = key => page.locator('.cit-book').filter({ hasText: key }).first().getByRole('button').click()

    await ready('인용 5곳')
    assert.equal(await page.locator('#cit-engine').innerText(), 'rhwp ' + engineId)
    assert.equal(await page.locator('#cit-engine').getAttribute('title'), 'rhwp ' + version)
    assert.equal(await page.locator('#cit-pages button').count(), 5)
    assert.match(await page.locator('#cit-pages button').first().getAttribute('aria-label'), /^\[1\]/)
    await checkPanes({ page, click, ready, dirty })
    await save('save', source)
    assert.deepEqual(readFileSync(source), readFileSync(join(examples, 'paper.hwp')))
    await ready()
    await save('output', source)
    await page.locator('#cit-toast').filter({ hasText: '다른 파일 이름' }).waitFor()
    assert.deepEqual(readFileSync(source), readFileSync(join(examples, 'paper.hwp')))
    console.log('OK 원본 바이트 보존과 덮어쓰기 방지')

    await page.locator('#cit-pages button').nth(3).click()
    await add('park2021')
    await watchKey(3, '\\cite[42-43]{park2021}')
    await page.keyboard.press('Control+z')
    await watchKey(3, '\\cite[42-43]{김2024}')
    await page.keyboard.press('Control+y')
    await watchKey(3, '\\cite[42-43]{park2021}')
    await save('output', output)
    assert.equal(await dirty(), true)
    await select('confirm', 2)
    await click('#cit-new')
    await idle()
    assert.equal(await dirty(), true)
    await save('save', null)
    assert.equal(await dirty(), true)
    await save('save', source)
    assert.equal(await dirty(), false)
    assert.match(body(source)[0][8], /\\cite\[42-43\]\{park2021\}/)
    const compiled = compileHwp(readFileSync(source), path => readFileSync(join(dir, path), 'utf8'),
      'numeric', { fonting: true })
    assert.deepEqual(body(output), compiled.output)
    console.log('OK 인용 위치 이동, 쪽 번호 보존, 실행 취소와 재실행, 두 저장 방식 및 취소')

    const paper = join(dir, '시험.hwpx')
    const compiledPaper = join(dir, '시험.compiled.hwpx')
    const bib = join(root, 'academic.bib')
    copyFileSync(join(examples, 'academic.hwpx'), paper)
    await select('open', paper)
    await click('#cit-open')
    await ready('참고문헌 6편')
    await page.selectOption('#cit-inline', 'apa')
    await page.selectOption('#cit-inline', 'ieee')
    await page.selectOption('#cit-biblio', 'apa')
    await click('#cit-settings summary')
    await page.selectOption('#cit-compress', 'yes')
    await click('#cit-settings summary')
    await ready('참고문헌 6편')
    await save('output', compiledPaper)
    const mixed = compileHwp(readFileSync(paper), () => readFileSync(bib, 'utf8'),
      { citation: 'ieee', bibliography: 'apa' }, { fonting: true, compressCitations: true })
    assert.deepEqual(body(compiledPaper), mixed.output)
    assert.deepEqual(readFileSync(paper), readFileSync(join(examples, 'academic.hwpx')))
    writeFileSync(bib, '@book{none,title={No match}}')
    await page.locator('#cit-note').filter({ hasText: '없는 키' }).waitFor()
    assert.equal(await page.locator('#cit-output').isDisabled(), true)
    assert.equal(await page.locator('#cit-save').isDisabled(), false)
    assert.equal(await page.locator('#cit-state').innerText(), '원본 표시 중')
    assert.equal(await page.locator('#cit-books .num').count(), 0)
    assert.equal(await page.locator('#cit-pages button').count(), 0)
    copyFileSync(join(examples, 'refs/academic.bib'), bib)
    await ready('참고문헌 6편')
    console.log('OK HWPX 양식 변경, 압축, 서지 오류와 자동 복구')

    await click('#cit-new')
    await idle()
    await select('open', join(root, 'paper.bib'))
    await click('#cit-bib')
    await click('#cit-append')
    await page.locator('#cit-append').waitFor({ state: 'hidden' })
    await click('[data-view="split"]')
    await page.locator('[aria-label="문서 편집 입력"]').first().focus()
    await page.keyboard.insertText('새 원고 \\cite{lee}')
    await page.locator('#cit-note').filter({ hasText: '없는 키' }).waitFor()
    await page.keyboard.press('ArrowLeft')
    await page.locator('#cit-search').fill('lee')
    await page.locator('#cit-search').press('ArrowDown')
    await page.keyboard.press('Enter')
    await ready('참고문헌 1편')
    await save('save', join(root, '새 원고.hwp'))
    const [lines] = body(join(root, '새 원고.hwp'))
    assert.equal(lines[0], '새 원고 \\cite{lee2025}')
    assert.equal(lines.at(-1), '\\references{paper.bib}')
    console.log('OK 새 문서, 서지 선택, 표지 추가, 키보드로 기존 키 완성')
    await testLayout({ page, directory, dir, select, click, ready, save, add })
    assert.deepEqual(logs, [])
  } finally {
    if (app) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.destroy())).catch(() => {})
      await app.close().catch(() => {})
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
