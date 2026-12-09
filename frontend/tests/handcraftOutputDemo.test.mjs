import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SOURCES, defaultFilters, dateRange, dateError, received, remaining, status, filterSources, totalsByUnit, groupSources } from '../public/demos/handcraft-output/domain.js'

const source = name => readFileSync(new URL(`../public/demos/handcraft-output/${name}`, import.meta.url), 'utf8')
const row = id => SOURCES.find(item => item.id === id)
test('output demo is isolated, read-only and does not persist credentials or fixtures', () => {
  assert.match(source('index.html'), /connect-src 'none'/)
  assert.match(source('index.html'), /form-action 'none'/)
  assert.doesNotMatch(source('app.js') + source('domain.js'), /fetch\(|XMLHttpRequest|localStorage|sessionStorage|\/api\/|@\/|\.\.\/\.\.\/src/)
  for (const file of ['app.js', 'styles.css']) assert.ok(source(file).length > 0)
})
test('defaults include all normal dispatched sources, including zero-receipt outputs', () => {
  const rows = filterSources(defaultFilters())
  assert.equal(rows.length, 8)
  assert.ok(rows.some(item => !item.receipts.length))
  assert.ok(rows.every(item => item.dispatched && !item.archived))
})
test('merchant and product multi-selections are unions internally and intersections together', () => {
  const filters = { ...defaultFilters(), merchants: ['afang', 'lin'], products: ['J-1026', 'J-1052'] }
  assert.deepEqual(filterSources(filters).map(item => item.id), ['s1', 's2', 's4', 's5'])
  assert.equal(filterSources({ ...filters, merchants: ['afang'], products: ['P-2086'] }).length, 0)
})
test('date shortcuts are inclusive, Monday-based and correct across calendar years', () => {
  assert.deepEqual(dateRange('week'), { start: '2026-11-16', end: '2026-11-22' })
  assert.deepEqual(dateRange('month'), { start: '2026-11-01', end: '2026-11-30' })
  assert.deepEqual(dateRange('lastMonth', '2026-01-05'), { start: '2025-12-01', end: '2025-12-31' })
  assert.deepEqual(dateRange('month', '2024-02-04'), { start: '2024-02-01', end: '2024-02-29' })
  assert.deepEqual(filterSources({ ...defaultFilters(), preset: 'custom', start: '2026-11-18', end: '2026-11-19' }).map(item => item.id), ['s2', 's5'])
})
test('dispatch date filtering retains all later receipt batches, not just selected months', () => {
  const rows = filterSources({ ...defaultFilters(), preset: 'lastMonth' })
  assert.deepEqual(rows.map(item => item.id), ['s3', 's6'])
  assert.equal(received(rows[0]), 147)
  assert.equal(received(rows[1]), 800)
  assert.equal(remaining(rows[0]), 0)
  assert.equal(remaining(rows[1]), 180)
})
test('invalid and incomplete custom dates never show misleading totals', () => {
  for (const dates of [{ start: '', end: '' }, { start: '2026-11-22', end: '2026-11-01' }, { start: '2026-02-30', end: '2026-03-01' }, { start: 'bad', end: 'bad' }]) {
    const filters = { ...defaultFilters(), preset: 'custom', ...dates }
    assert.ok(dateError(filters))
    assert.deepEqual(filterSources(filters), [])
  }
})
test('losses settle sources explicitly and remaining clamps per source before summing', () => {
  assert.equal(status(row('s2')), 'unreceived')
  assert.equal(status(row('s1')), 'partial')
  assert.equal(status(row('s3')), 'settled')
  assert.equal(remaining({ ...row('s3'), loss: 100 }), 0)
  const over = { ...row('s2'), expected: 10, receipts: [{ qty: 20 }] }
  const outstanding = { ...row('s2'), expected: 10 }
  assert.equal(totalsByUnit([over, outstanding])[0].remaining, 10)
  assert.deepEqual(filterSources({ ...defaultFilters(), progress: 'unreceived' }).map(item => item.id), ['s2', 's5', 's7'])
  assert.deepEqual(filterSources({ ...defaultFilters(), progress: 'settled' }).map(item => item.id), ['s3', 's8'])
})
test('unit totals stay separate and both grouping views retain independent sources', () => {
  const rows = filterSources(defaultFilters())
  assert.deepEqual(totalsByUnit(rows), [
    { unit: '对', expected: 740, received: 380, loss: 5, remaining: 355 },
    { unit: '条', expected: 330, received: 147, loss: 3, remaining: 180 },
    { unit: '个', expected: 1600, received: 800, loss: 20, remaining: 780 },
    { unit: '只', expected: 120, received: 120, loss: 0, remaining: 0 },
  ])
  const before = structuredClone(rows)
  for (const view of ['merchant', 'product']) {
    const groups = groupSources(rows, view)
    assert.equal(groups.flatMap(group => group.items.flatMap(item => item.sources)).length, 8)
    assert.ok(groups.flatMap(group => group.items).every(item => new Set(item.sources.map(source => source.unit)).size === 1))
    const merged = groups.flatMap(group => group.items).find(item => item.merchant === 'afang' && item.product === 'J-1026')
    assert.equal(merged.sources.length, 2)
    assert.equal(merged.expected, 500)
    assert.equal(merged.remaining, 295)
  }
  assert.deepEqual(rows, before)
})
test('archived reference dates are retained with explicit caveats, drafts never enter any scope', () => {
  const archived = filterSources({ ...defaultFilters(), archive: 'archived' })
  assert.equal(archived.length, 2)
  assert.ok(archived.every(item => item.dateKind === 'reference'))
  assert.equal(filterSources({ ...defaultFilters(), archive: 'all' }).length, 10)
  assert.match(source('app.js'), /单据日期参考/)
  assert.match(source('index.html'), /正式接入前需核实/)
})
