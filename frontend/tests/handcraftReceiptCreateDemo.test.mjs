import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { outputs, materials, balance, scoped, visibleOutputs, totals, validateLine } from '../public/demos/handcraft-receipt-create/domain.js'

const makeState = extra => ({ supplier: '阿芳手工坊', code: '', search: '', date: '', filter: 'all', selected: {}, returns: {}, ...extra })
test('receipt demo keeps distinct source rows and settled sources', () => {
  const rows = visibleOutputs(makeState())
  assert.equal(rows.length, 5)
  assert.equal(rows.filter(r => r.sku === 'SP-DEMO-0101').length, 2)
  assert.equal(balance(rows.find(r => r.id === 'o5')), 0)
  assert.equal(balance(rows.find(r => r.id === 'o4')), 295)
  assert.equal(visibleOutputs(makeState({ filter: 'remaining' })).length, 4)
})
test('receipt code is scoped to merchant and original source', () => {
  assert.deepEqual(scoped(outputs, '阿芳手工坊', 'AF028').map(r => r.id), ['o1', 'o2'])
  assert.equal(scoped(outputs, '小林工作室', 'AF028').length, 0)
  assert.equal(scoped(materials, '阿芳手工坊', 'AF028').length, 2)
})
test('search and date filter preserve selections and full receipt totals', () => {
  const state = makeState({ selected: { o1: { qty: '120', price: '1.8', weight: '' }, o2: { qty: '80', price: '0.65', weight: '' } } })
  assert.equal(totals(state).amount, 268)
  state.search = 'SP-DEMO-0102'; state.date = '2026-11-18'
  assert.deepEqual(visibleOutputs(state).map(r => r.id), ['o2'])
  assert.equal(totals(state).amount, 268)
  assert.deepEqual(totals(state).units, { 条: 120, 对: 80 })
  state.search = ''; state.filter = 'selected'
  assert.equal(visibleOutputs(state).length, 2)
})
test('over-receipt is allowed including settled sources, unknown prices are distinct from zero', () => {
  const t = totals(makeState({ selected: { o1: { qty: '135', price: '1.8', weight: '' }, o5: { qty: '8', price: '', weight: '' }, o2: { qty: '1', price: '0', weight: '' } } }))
  assert.equal(t.over, 2)
  assert.equal(t.unpriced, 1)
  assert.equal(t.amount, 243)
  assert.equal(validateLine({ qty: '135', price: '0', weight: '' }), '')
})
test('output integer quantities and nonnegative seven-decimal prices are validated', () => {
  for (const qty of ['', '0', '-1', '1.5', 'Infinity', 'bad']) assert.notEqual(validateLine({ qty, price: '', weight: '' }), '')
  for (const price of ['-1', 'bad', 'Infinity', '0.12345678']) assert.notEqual(validateLine({ qty: '1', price, weight: '' }), '')
  assert.equal(validateLine({ qty: '1', price: '0.1234567', weight: '0.5' }), '')
  assert.notEqual(validateLine({ qty: '1', price: '', weight: '-0.5' }), '')
})
test('material returns allow positive four-decimal quantities without artificial remaining cap', () => {
  for (const qty of ['0.0001', '1.2345', '999']) assert.equal(validateLine({ qty }, true), '')
  for (const qty of ['', '0', '-1', '0.00001', '1.23456']) assert.notEqual(validateLine({ qty }, true), '')
})
test('demo is standalone, isolated, with explicit preview-only final action', () => {
  const root = new URL('../public/demos/handcraft-receipt-create/', import.meta.url)
  const html = readFileSync(new URL('index.html', root), 'utf8')
  const app = readFileSync(new URL('app.js', root), 'utf8')
  assert.match(html, /connect-src 'none'/)
  assert.match(html, /form-action 'none'/)
  assert.match(app, /完成演示，不提交/)
  assert.doesNotMatch(app, /\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|axios|sendBeacon|WebSocket/)
  assert.match(html, /id="mobile-review"/)
  assert.match(app, /data-input="weight"/)
  assert.match(app, /switch-dialog/)
  assert.match(app, /另有.*条已选来源被筛选隐藏/)
})
