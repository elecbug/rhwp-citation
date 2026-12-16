// Run with npm run test:bibtex on a machine with the four classic .bst files.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { HwpDocument } from '@rhwp/core'
import { classicBibtex } from '../src/bibtex-cli.ts'
import { compileHwp, readBody } from '../src/hwp.ts'
import { initRhwp } from '../src/node.ts'

initRhwp()
const readBib = (path: string) => readFileSync(new URL(`../examples/${path}`, import.meta.url), 'utf8')

for (const style of ['plain', 'abbrv', 'unsrt', 'ieeetr']) {
  test(`${style}.bst의 실제 문헌 순서, 본문 번호, 텍스트와 서식을 확인한다`, () => {
    const sorted = style === 'plain' || style === 'abbrv'
    const bookNumber = sorted ? 3 : 4
    for (const ext of ['hwp', 'hwpx']) {
      const src = readFileSync(new URL(`../examples/academic.${ext}`, import.meta.url))
      const plan = compileHwp(src, readBib, 'ieee', {
        fonting: true, compressCitations: true, bibtex: classicBibtex(style),
      })
      assert.equal(plan.references.length, 6)
      assert.match(plan.references[bookNumber - 1], /Editing research papers/i)
      assert.match(plan.references[0], sorted ? /citation dataset/i : /Reading citations on paper/i)
      assert.equal(plan.edits[0].replacement, sorted ? '[3]–[6]' : '[1]–[4]')
      assert.equal(plan.edits[3].replacement, `[${bookNumber}, pp. 42–43]`)
      assert.match(plan.references.join(' '), /Working paper/)
      assert.doesNotMatch(plan.references.join(' '), /Version 2|\\(?:bibitem|em|newblock|url)\b/)
      const result = new HwpDocument(plan.bytes)
      try {
        assert.deepEqual(readBody(result), plan.output)
        const runs = plan.fontRuns.filter(run => run.props.italic).map(({ paragraph, start, end }) => {
          assert.equal(JSON.parse(result.getCharPropertiesAt(0, paragraph, start)).italic, true)
          return Array.from(plan.output[0][paragraph]).slice(start, end).join('')
        })
        assert.ok(runs.includes('replication guide'))
        assert.ok(runs.includes('Journal of Document Design'))
        assert.ok(runs.includes('Proceedings of the Symposium on Document Design'))
      } finally {
        result.free()
      }
    }
  })
}
