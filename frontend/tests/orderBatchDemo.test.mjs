import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import * as D from '../public/demos/order-batch/domain.js'

const source = file => readFileSync(new URL(`../public/demos/order-batch/${file}`, import.meta.url), 'utf8')
const unchanged = (state, fn) => { const before = structuredClone(state); assert.throws(fn); assert.deepEqual(state, before) }
const arrangeDraft = (extra = {}) => ({ supplier: '青禾手作', target: '', reviewed: true, rows: [{ lineId: 'L1', plan: 200, share: 150 }, { lineId: 'L4', plan: 100, share: 100 }], ...extra })
function harness(hash = '', state = D.createState()) {
  const listeners = {}, modalListeners = {}, app = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null }
  const modal = { innerHTML: '', addEventListener: (type, fn) => { modalListeners[type] = fn }, showModal() { this.open = true }, close() { this.open = false } }
  const focus = { focus() {} }
  const context = {
    demoDomain: { ...D, createState: () => state }, location: { hash },
    document: { activeElement: focus, querySelector: s => s === '#app' ? app : modal, addEventListener: (type, fn) => { listeners[type] = fn } },
    window: { addEventListener() {} }, setTimeout() {}, clearTimeout() {},
  }
  runInNewContext(source('app.js').replace(/^import \* as D from ['"][^'"]+['"]/, 'const D = demoDomain'), context)
  return { app, modal, context, listeners, modalListeners, state }
}

test('standalone demo blocks business connections and does not use credentials, storage or production modules', () => {
  assert.match(source('index.html'), /connect-src 'none'/)
  assert.match(source('index.html'), /form-action 'none'/)
  assert.doesNotMatch(source('app.js') + source('domain.js'), /fetch\(|XMLHttpRequest|localStorage|sessionStorage|\/api\/|@\/|\.\.\/\.\.\/src/)
  assert.match(source('styles.css'), /@media \(max-width: 768px\)/)
})
test('real details render all rows and the pending filter without changing summary', () => {
  const h = harness()
  assert.equal((h.app.innerHTML.match(/data-line="L/g) || []).length, 6)
  const total = h.app.innerHTML.match(/¥([\d,]+)/)[1]
  runInNewContext("ui.filter = 'pending'; render()", h.context)
  assert.equal((h.app.innerHTML.match(/data-line="L/g) || []).length, 4)
  assert.equal(h.app.innerHTML.match(/¥([\d,]+)/)[1], total)
  assert.doesNotMatch(h.app.innerHTML, /data-line="L3"|data-line="L5"/)
})
test('unknown historical gaps are never silently treated as zero', () => {
  const state = D.createState(); state.historical = true
  assert.equal(D.gap(state, state.lines[0]), null)
  assert.equal(D.visibleLines(state, 'pending').length, 6)
  assert.match(harness('', state).app.innerHTML, /历史实发尚未核实/)
})
test('production renders independent collapse controls and cross-order multi-select', () => {
  const { app } = harness('#production')
  assert.equal((app.innerHTML.match(/data-action="collapse"/g) || []).length, 5)
  for (const text of ['本单生产需求', '手工生产安排', '配件备料与 BOM', '全部展开', '全部收起', 'HC-0201', 'HC-0202', 'data-check="output"', 'data-check="group"']) assert.ok(app.innerHTML.includes(text), text)
  assert.match(app.innerHTML, /aria-label="选择 HC-0198 产出 O6"[^>]*disabled/)
})
test('arranging multiple same-product rows creates one order with independent outputs', () => {
  const state = D.createState(), before = structuredClone(state)
  const id = D.arrange(state, arrangeDraft())
  assert.equal(id, 'HC-0204'); assert.equal(state.orders.length, before.orders.length + 1)
  assert.equal(state.outputs.length, before.outputs.length + 2)
  assert.deepEqual(state.outputs.at(-2).allocations, { L1: 150 })
  assert.deepEqual(state.outputs.at(-1).allocations, { L4: 100 })
  assert.equal(state.outputs.at(-1).order, id); assert.equal(state.outputs.at(-2).order, id)
  assert.notEqual(state.outputs.at(-1).id, state.outputs.at(-2).id)
  assert.deepEqual(state.lines, before.lines)
  assert.deepEqual(state.outputs.slice(0, before.outputs.length), before.outputs)
})
test('explicit append preserves original outputs and all unrelated customer shares', () => {
  const state = D.createState(), before = structuredClone(state)
  const id = D.arrange(state, arrangeDraft({ target: 'HC-0201' }))
  assert.equal(id, 'HC-0201'); assert.deepEqual(state.orders, before.orders)
  assert.deepEqual(state.outputs.slice(0, before.outputs.length), before.outputs)
  assert.ok(state.outputs.slice(-2).every(o => o.order === id))
})
test('different products with different units share one new supplier order without merging', () => {
  const state = D.createState()
  const id = D.arrange(state, arrangeDraft({ rows: [{ lineId: 'L2', plan: 200, share: 150 }, { lineId: 'L6', plan: 100, share: 100 }] }))
  assert.ok(state.outputs.slice(-2).every(o => o.order === id))
  assert.deepEqual(state.outputs.slice(-2).map(o => [o.product, o.unit]), [['P2', '条'], ['P5', '对']])
})
test('wrong supplier, archived target and nonexistent target reject the whole batch', () => {
  const state = D.createState()
  for (const target of ['HC-0203', 'HC-0198', 'missing']) unchanged(state, () => D.arrange(state, arrangeDraft({ target })))
})
test('arrange validates all rows before creating order, output or event', () => {
  const state = D.createState(), draft = arrangeDraft()
  draft.rows[1].share = 201
  unchanged(state, () => D.arrange(state, draft))
  for (const bad of ['', ' ', null, true, [], -1, 1.5, Infinity, '1e999']) {
    const d = arrangeDraft(); d.rows[1].plan = bad
    unchanged(state, () => D.arrange(state, d))
  }
})
test('reference batch requires explicit human review, no automatic legacy allocation', () => {
  const state = D.createState()
  unchanged(state, () => D.arrange(state, arrangeDraft({ reviewed: false })))
  assert.equal(D.planned(state, 'L1'), 100)
  assert.notEqual(D.remaining(state, state.lines[0]), D.gap(state, state.lines[0]))
})
test('excess production remains public plan, not reservation or shipment', () => {
  const state = D.createState(), lines = structuredClone(state.lines)
  D.arrange(state, arrangeDraft())
  const o = state.outputs.at(-2)
  assert.equal(o.plan - o.other - D.own(o), 50)
  assert.deepEqual(state.lines, lines)
})
test('cross-order multi-output allocation commits together, leaving unselected outputs and other clients intact', () => {
  const state = D.createState(), before = structuredClone(state)
  D.allocate(state, [
    { outputId: 'O1', allocations: { L1: 250, L4: 100 } },
    { outputId: 'O2', allocations: { L2: 300 } },
    { outputId: 'O3', allocations: { L1: 150, L4: 50 } },
  ])
  assert.equal(D.planned(state, 'L1'), 400); assert.equal(D.planned(state, 'L4'), 150)
  assert.equal(D.planned(state, 'L2'), 300)
  assert.deepEqual(state.outputs.map(o => o.other), before.outputs.map(o => o.other))
  assert.deepEqual(state.outputs.slice(3), before.outputs.slice(3))
  assert.deepEqual(state.lines, before.lines)
})
test('combined demand overflow across otherwise valid outputs cannot partially save', () => {
  const state = D.createState()
  unchanged(state, () => D.allocate(state, [
    { outputId: 'O1', allocations: { L1: 400 } },
    { outputId: 'O3', allocations: { L1: 300 } },
  ]))
})
test('capacity is shared by duplicate rows of one product, not counted once per row', () => {
  const state = D.createState()
  unchanged(state, () => D.allocate(state, [{ outputId: 'O1', allocations: { L1: 300, L4: 150 } }]))
})
test('allocation rejects unrelated product, unit mismatch, archived source and duplicate source', () => {
  const state = D.createState()
  unchanged(state, () => D.allocate(state, [{ outputId: 'O1', allocations: { L2: 1 } }]))
  state.outputs[0].unit = '个'
  unchanged(state, () => D.allocate(state, [{ outputId: 'O1', allocations: { L1: 1 } }]))
  unchanged(state, () => D.allocate(state, [{ outputId: 'O6', allocations: { L5: 100 } }]))
  unchanged(state, () => D.allocate(state, [{ outputId: 'O3', allocations: {} }, { outputId: 'O3', allocations: {} }]))
})
test('replace semantics allow zero and do not double-add existing shares', () => {
  const state = D.createState()
  D.allocate(state, [{ outputId: 'O1', allocations: { L1: 100, L4: 0 } }])
  assert.equal(D.planned(state, 'L1'), 100)
  D.allocate(state, [{ outputId: 'O1', allocations: { L1: 0, L4: 0 } }])
  assert.equal(D.planned(state, 'L1'), 0)
  assert.equal(state.outputs[1].allocations.L2, 100)
})
test('opening, editing and canceling real batch dialog makes no business-state changes', () => {
  const h = harness('#production'), before = structuredClone(h.state)
  runInNewContext("ui.lines.add('L1'); ui.lines.add('L4'); showDialog('arrange'); draft.rows[0].plan = 123; closeDialog()", h.context)
  assert.equal(h.modal.open, false)
  assert.deepEqual(h.state, before)
  assert.equal(runInNewContext('ui.lines.size', h.context), 2)
  runInNewContext("ui.outputs.add('O1'); ui.outputs.add('O3'); showDialog('allocate'); draft.rows[0].allocations.L1 = 300; closeDialog()", h.context)
  assert.deepEqual(h.state, before)
  assert.equal(runInNewContext('ui.outputs.size', h.context), 2)
})
test('collapse hides existing DOM without remounting; selections and filter survive page renders', () => {
  const h = harness('#production')
  runInNewContext("ui.lines.add('L1'); ui.outputs.add('O3'); ui.keyword = '0202'; ui.closed.add('handcraft'); render()", h.context)
  assert.match(h.app.innerHTML, /id="body-handcraft" hidden/)
  assert.match(h.app.innerHTML, /value="0202"/)
  assert.equal(runInNewContext("ui.lines.has('L1') && ui.outputs.has('O3')", h.context), true)
  assert.match(source('app.js'), /querySelector\(`#body-\$\{id\}`\)\.hidden = !open/)
})
test('live allocation review shows both shared source capacity and combined exact-line totals', () => {
  const h = harness('#production')
  runInNewContext("ui.outputs.add('O1'); ui.outputs.add('O3'); showDialog('allocate'); draft.rows[0].allocations.L1 = 400; draft.rows[1].allocations.L1 = 300", h.context)
  const html = runInNewContext('allocationSummary()', h.context)
  assert.match(html, /所选产出/); assert.match(html, /可供本单上限/)
  assert.match(html, /700 对 · 超出上限/)
  runInNewContext("draft.rows[0].allocations.L1 = ''", h.context)
  assert.match(runInNewContext('allocationSummary()', h.context), /待填写/)
})
test('all user-origin text is escaped in product and event rendering', () => {
  const state = D.createState(); state.lines[0].name = '<img src=x onerror=alert(1)>'; state.events.push('<script>alert(1)</script>')
  const html = harness('#production', state).app.innerHTML
  assert.match(html, /&lt;img/); assert.match(html, /&lt;script/)
  assert.doesNotMatch(html, /<img src=x|<script>alert/)
})
