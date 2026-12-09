import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  catalog, materials, filterCatalog, makeOutput, materialRows, applyOutputDraft,
  positiveInteger, positiveQuantity, byUnit, summarize, validateDraft, suggestedQuantity,
} from '../public/demos/handcraft-create/model.js'

test('create demo catalog has independent jewelry and composite product identities and valid BOM references', () => {
  assert.equal(new Set(catalog.map(row => row.key)).size, catalog.length)
  assert.ok(catalog.some(row => row.kind === 'jewelry'))
  assert.ok(catalog.some(row => row.kind === 'part'))
  for (const product of catalog) for (const bom of product.bom) assert.ok(materials.some(row => row.id === bom.id))
})
test('catalog combines name/id search, kind filter and selected-only without changing selection', () => {
  const selectedKeys = [catalog[0].key, catalog[2].key]
  assert.deepEqual(filterCatalog({ search: ' sp-0086 ' }).map(row => row.key), [catalog[0].key])
  assert.deepEqual(filterCatalog({ search: '珍珠', kind: 'part', selectedOnly: true, selectedKeys }).map(row => row.key), [catalog[2].key])
  assert.equal(filterCatalog({ search: 'does-not-exist' }).length, 0)
  assert.equal(selectedKeys.length, 2)
})
test('integer outputs and four-decimal materials reject empty, fractional and nonfinite values', () => {
  for (const value of ['', null, undefined, '0', '-1', '1.5', 'bad', Infinity]) assert.equal(positiveInteger(value), false)
  for (const value of [1, '85', 999999]) assert.equal(positiveInteger(value), true)
  for (const value of ['', null, '0', '-1', '1.00001', 'bad', Infinity, 1000000]) assert.equal(positiveQuantity(value), false)
  for (const value of ['0.0001', '1.2345', 63]) assert.equal(positiveQuantity(value), true)
})
test('BOM quantities follow the latest output and never silently use one for empty input', () => {
  const output = makeOutput(catalog[0].key, 85)
  assert.deepEqual(materialRows(output).map(row => row.qty), [340, 170, 170])
  output.qty = ''
  assert.ok(materialRows(output).every(row => row.qty === null && row.theoretical === null))
  output.qty = '63'
  assert.deepEqual(materialRows(output).map(row => row.qty), [252, 126, 126])
})
test('fractional chain BOM is rounded to four decimals', () => {
  const output = makeOutput(catalog[1].key, 63)
  assert.equal(materialRows(output)[0].qty, 28.35)
})
test('manual material overrides survive quantity edits, including invalid blank values until explicitly restored', () => {
  const output = makeOutput(catalog[0].key, 100)
  output.overrides['PJ-0101'] = '450'
  output.overrides['PJ-0102'] = ''
  output.qty = 85
  let rows = materialRows(output)
  assert.deepEqual(rows.map(row => row.qty), ['450', '', 170])
  assert.equal(rows[0].theoretical, 340)
  delete output.overrides['PJ-0101']
  rows = materialRows(output)
  assert.equal(rows[0].qty, 340)
  assert.equal(rows[0].manual, false)
})
test('draft merge keeps existing material adjustments and independently copies new quantities, units and notes', () => {
  const current = [makeOutput(catalog[0].key, 100)]
  current[0].overrides['PJ-0101'] = 450
  const drafts = structuredClone(current)
  drafts[0].qty = '85'
  drafts[0].note = '按款分袋'
  drafts.push({ ...makeOutput(catalog[2].key, 63), unit: '件' })
  const merged = applyOutputDraft(current, drafts)
  assert.equal(merged[0].qty, 85)
  assert.equal(merged[0].note, '按款分袋')
  assert.equal(merged[0].overrides['PJ-0101'], 450)
  assert.equal(merged[1].unit, '件')
  merged[0].overrides['PJ-0101'] = 999
  assert.equal(current[0].qty, 100)
  assert.equal(current[0].overrides['PJ-0101'], 450)
})
test('invalid or duplicate draft rows are rejected without modifying the main draft', () => {
  const current = [makeOutput(catalog[0].key, 100)]
  assert.throws(() => applyOutputDraft(current, [{ ...current[0], qty: '' }]), /正整数/)
  assert.throws(() => applyOutputDraft(current, [current[0], current[0]]), /重复/)
  assert.equal(current[0].qty, 100)
})
test('suggested material includes reference allowance but actual starts at theoretical use', () => {
  const rows = materialRows(makeOutput(catalog[0].key, 100))
  assert.equal(rows[0].qty, 400)
  assert.equal(rows[0].suggested, 450)
  assert.equal(suggestedQuantity(200, { tier: 'medium' }), 215)
  assert.equal(suggestedQuantity(3000, { tier: 'small' }), 3060)
})
test('same material stays in its source group; counts and totals are aggregated by unit, never mixed', () => {
  const outputs = [makeOutput(catalog[0].key, 100), makeOutput(catalog[1].key, 80), makeOutput(catalog[2].key, 60)]
  const total = summarize(outputs)
  assert.deepEqual(total.outputs, [{ unit: '对', qty: 100 }, { unit: '条', qty: 140 }])
  assert.equal(total.materialKinds, 6)
  assert.equal(total.materialLines, 9)
  assert.deepEqual(total.materials, [{ unit: '个', qty: 1200 }, { unit: '颗', qty: 380 }, { unit: '米', qty: 36 }])
  assert.deepEqual(byUnit([{ unit: '米', qty: .1 }, { unit: '米', qty: .2 }]), [{ unit: '米', qty: .3 }])
})
test('missing BOM can be supplemented, and material-only drafts are allowed', () => {
  const output = makeOutput(catalog.find(row => !row.bom.length).key, 10)
  assert.equal(summarize([output]).missingBom, 1)
  assert.match(validateDraft('A', 'new', '', [output], []), /至少/)
  const extras = [{ id: 'PJ-0901', qty: 10, unit: '个', manual: true }]
  assert.equal(validateDraft('A', 'new', '', [output], extras), '')
  assert.equal(validateDraft('A', 'new', '', [], extras), '')
})
test('creation validates supplier, explicit append target and every material including manual blanks', () => {
  const output = makeOutput(catalog[0].key, 1)
  assert.match(validateDraft('', 'new', '', [output], []), /商家/)
  assert.match(validateDraft('A', 'append', '', [output], []), /明确/)
  assert.equal(validateDraft('A', 'append', 'HC-DEMO-024', [output], []), '')
  output.overrides['PJ-0101'] = ''
  assert.match(validateDraft('A', 'new', '', [output], []), /实际发出/)
  output.qty = ''
  assert.match(validateDraft('A', 'new', '', [output], []), /正整数/)
})
test('standalone preview cannot call APIs, persist data or submit a real order', () => {
  const root = new URL('../public/demos/handcraft-create/', import.meta.url)
  const html = readFileSync(new URL('index.html', root), 'utf8')
  const app = readFileSync(new URL('app.js', root), 'utf8')
  assert.match(html, /connect-src 'none'/)
  assert.match(html, /form-action 'none'/)
  assert.doesNotMatch(app, /\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|axios|sendBeacon|WebSocket|\/api\//)
  assert.match(app, /未创建任何单据/)
  assert.match(html, /id="mobile-review"/)
  assert.match(app, /addEventListener\('input'/)
  assert.match(app, /structuredClone\(state.outputs\)/)
})
