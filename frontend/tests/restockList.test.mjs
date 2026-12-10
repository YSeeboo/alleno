import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'
import { effectScope } from 'vue'

// Exercise the production page state and submit handler without a browser.
const source = readFileSync(new URL('../src/views/restock/RestockList.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'restock-test' }).content
  .replace(/^import \{ (.+) \} from '([^']+)'$/gm, (_, names, path) => {
    if (path === 'vue') {
      const bindings = names.replace('onMounted, ', '')
      return `import { ${bindings} } from '${import.meta.resolve('vue')}'\nconst onMounted = () => {}`
    }
    if (path.startsWith('@/')) return `const { ${names} } = globalThis.restockTest`
    return `const { ${names} } = { useMessage: () => ({ success() {} }) }`
  })

test('supplier filter scopes totals, notes, and one-click registration to the visible source', async () => {
  const summary = [{ part_id: 'PJ-1', part_name: '金色小圆环', current_stock: 0, sources: [
    { request_id: 1, handcraft_order_id: 'HC-1', supplier_name: '王师傅', note: '要亮金', qty: 80, restocked_qty: 40, revision: 2 },
    { request_id: 2, handcraft_order_id: 'HC-2', supplier_name: '李师傅', note: '同上批规格', qty: 50, restocked_qty: 0, revision: 1 },
  ] }, { part_id: 'PJ-2', part_name: '银色细链', current_stock: 12, sources: [
    { request_id: 3, handcraft_order_id: 'HC-2', supplier_name: '李师傅', qty: 22, restocked_qty: 0, revision: 1 },
  ] }]
  const submitted = []
  globalThis.restockTest = {
    useAuthStore: () => ({ hasPermission: () => true }),
    listRestockSummary: async () => ({ data: structuredClone(summary) }),
    registerRestock: async (items) => {
      submitted.push(items)
      for (const { request_id, qty } of items) {
        const sources = summary[0].sources
        const source = sources.find((source) => source.request_id === request_id)
        source.qty -= qty
        source.restocked_qty += qty
        source.revision += 1
        summary[0].sources = sources.filter((source) => source.qty > 0)
      }
    },
  }
  const scope = effectScope()
  try {
    const { default: component } = await import(`data:text/javascript;base64,${Buffer.from(script).toString('base64')}`)
    const page = scope.run(() => component.setup({}, { expose() {} }))
    await page.loadSummary()
    assert.equal(page.filteredRows.value[0].totalQty, 130)
    assert.equal(page.filteredRows.value[0].noteCount, 2)
    page.supplierFilter.value = '王师傅'
    const row = () => page.filteredRows.value[0]
    assert.equal(page.filteredRows.value.length, 1)
    assert.equal(page.totalSourceCount.value, 1)
    assert.equal(page.zeroStockCount.value, 1)
    assert.equal(row().totalQty, 80)
    assert.equal(row().noteCount, 1)
    assert.deepEqual(row().suppliers, ['王师傅'])
    page.openRegistration(row(), row().sources[0])
    page.batchQuantity.value = '81'
    assert.equal(page.validQuantity.value, false)
    page.batchQuantity.value = '25'
    assert.match(page.quantityHint.value, /55/)
    await page.submitRegistration()
    assert.equal(row().sources[0].restocked_qty, 65)
    page.openRegistration(row())
    assert.deepEqual(page.registration.value.sources.map((source) => source.handcraft_order_id), ['HC-1'])
    await page.submitRegistration()
    assert.deepEqual(submitted, [[{ request_id: 1, qty: 25, expected_revision: 2 }], [{ request_id: 1, qty: 55, expected_revision: 3 }]])
    assert.equal(page.filteredRows.value.length, 0)
    page.supplierFilter.value = ''
    assert.equal(row().totalQty, 50)
    assert.equal(row().sources[0].note, '同上批规格')
  } finally {
    scope.stop()
    delete globalThis.restockTest
  }
})
