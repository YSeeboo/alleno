import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'

const source = readFileSync(new URL('../src/components/fulfillment/OrderSampleSources.vue', import.meta.url), 'utf8')
const moduleUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
const vue = moduleUrl(`
  export { computed, ref } from ${JSON.stringify(import.meta.resolve('vue'))};
  export const onMounted = fn => globalThis.__sampleSourceTest.load = fn;
  export const onBeforeUnmount = fn => globalThis.__sampleSourceTest.dispose = fn;
`)
const script = compileScript(parse(source).descriptor, { id: 'sample-source-test' })
const { default: Component } = await import(moduleUrl(script.content
  .replace(/from 'vue'/, `from ${JSON.stringify(vue)}`)
  .replace(/import \{ (.+) \} from 'naive-ui'/, (_, names) => `const ${names.split(', ').map(name =>
    name === 'useMessage' ? 'useMessage = () => ({ success() {} })' : `${name} = {}`).join(', ')}`)
  .replace(/import OrderSection from '[^']+'/, 'const OrderSection = {}')
  .replace(/import \{ (.+) \} from '@\/api\/orderSampleSources'/, (_, names) => `const ${names.split(', ').map(name =>
    `${name} = (...args) => globalThis.__sampleSourceTest.api.${name}(...args)`).join(', ')}`)))

const option = { source_type: 'handcraft', source_item_id: 15, production_order_id: 'HC-1', supplier_name: '工坊',
  product_id: 'J-1', product_name: '样品', received: '3.0000', unit: '条', revision: 'snapshot-version' }
const record = { ...option, id: 8, note: '确认', source_state: 'current' }

function setup(overrides = {}, api = {}) {
  const state = { api: { listSampleSources: async () => ({ data: [] }), ...api } }
  globalThis.__sampleSourceTest = state
  const props = { orderId: 'OR-1', editable: true, sourceTypes: ['handcraft', 'plating'], ...overrides }
  return { ctx: Component.setup(props, { expose() {} }), state }
}

test('登记提交精确产出身份而不提交数量，编辑只能更新备注', async () => {
  const calls = []
  const { ctx, state } = setup({}, {
    searchSampleSources: async (...args) => { calls.push(args); return { data: [option] } },
    createSampleSource: async (...args) => { calls.push(args); return { data: record } },
    updateSampleNote: async (...args) => { calls.push(args); return { data: { ...record, note: '已调整' } } },
  })
  await state.load()
  ctx.openEditor()
  assert.equal(Boolean(ctx.canSave.value), false)
  ctx.setQuery('  HC-1 ')
  await ctx.search()
  assert.match(ctx.options.value[0].label, /#15.*样品.*实收 3 条/)
  ctx.selectedId.value = 15
  ctx.draft.value.note = ' 确认 '
  await ctx.save()
  assert.equal(ctx.canOpen(ctx.rows.value[0]), true)
  ctx.openEditor(ctx.rows.value[0])
  ctx.draft.value.note = '已调整'
  await ctx.save()
  assert.deepEqual(calls, [
    ['OR-1', 'handcraft', 'HC-1'],
    ['OR-1', { source_type: 'handcraft', source_item_id: 15, revision: 'snapshot-version', note: '确认' }],
    ['OR-1', 8, { note: '已调整' }],
  ])
})

test('切换加工类型忽略仍在途的搜索结果，即使两个模块的明细编号相同', async () => {
  let resolveOld
  const old = new Promise(resolve => { resolveOld = resolve })
  const { ctx, state } = setup({}, { searchSampleSources: (_, type) => type === 'handcraft' ? old : {
    data: [{ ...option, source_type: 'plating', production_order_id: 'EP-1' }],
  } })
  await state.load()
  ctx.openEditor()
  ctx.setQuery('样品')
  const outdated = ctx.search()
  ctx.setType('plating')
  await ctx.search()
  resolveOld({ data: [option] }); await outdated
  assert.match(ctx.options.value[0].label, /EP-1/)
  assert.equal(ctx.selectedId.value, null)
})

test('只读仍展示快照，无加工权限或原明细失效时不能跳转', async () => {
  const { ctx, state } = setup({ editable: false, sourceTypes: ['plating'] }, { listSampleSources: async () => ({ data: [record] }) })
  await state.load()
  assert.deepEqual(ctx.rows.value, [record])
  assert.equal(ctx.canOpen(record), false)
  assert.equal(ctx.canOpen({ ...record, source_type: 'plating', source_state: 'unavailable' }), false)
  assert.equal(ctx.canOpen({ ...record, source_type: 'plating', source_state: 'reduced' }), true)
  ctx.openEditor(record)
  await ctx.remove(record)
  assert.equal(ctx.draft.value, null)
  assert.deepEqual(ctx.rows.value, [record])
  assert.equal(ctx.listError.value, '')
})
