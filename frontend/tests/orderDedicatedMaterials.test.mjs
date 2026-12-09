import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileScript, compileTemplate, parse } from '@vue/compiler-sfc'

const source = readFileSync(new URL('../src/components/fulfillment/OrderDedicatedMaterials.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = compileScript(descriptor, { id: 'dedicated-materials-test' })
const moduleUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
const vue = moduleUrl(`
  export { computed, ref } from ${JSON.stringify(import.meta.resolve('vue'))};
  export const onMounted = fn => globalThis.__dedicatedMaterialsTest.load = fn;
  export const onBeforeUnmount = fn => globalThis.__dedicatedMaterialsTest.unmount = fn;
`)
const Component = (await import(moduleUrl(script.content
  .replace(/from 'vue'/, `from ${JSON.stringify(vue)}`)
  .replace(/import \{ (.+) \} from 'naive-ui'/, (_, names) => `const ${names.split(', ').map(name => name === 'useMessage'
    ? 'useMessage = () => ({ success: text => globalThis.__dedicatedMaterialsTest.messages.push(text) })' : `${name} = {}`).join(', ')}`)
  .replace(/import OrderSection from '[^']+'/, 'const OrderSection = {}')
  .replace(/import \{ (.+) \} from '@\/api\/dedicatedMaterials'/, (_, names) => `const ${names.split(', ').map(name =>
    `${name} = (...args) => globalThis.__dedicatedMaterialsTest.api.${name}(...args)`).join(', ')}`)))).default

const part = { part_id: 'P001', part_name: '金扣', unit: '个' }
const sameName = { part_id: 'P002', part_name: '金扣', unit: '米' }
const row = { ...part, id: 12, quantity: '30.0000', note: '金色款' }
const result = data => ({ data })
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setup({ editable = true, api = {} } = {}) {
  const state = { messages: [], api: {
    listDedicatedMaterials: async () => result([]),
    searchDedicatedMaterialParts: async () => result([part, sameName]),
    ...api,
  } }
  globalThis.__dedicatedMaterialsTest = state
  const ctx = Component.setup({ orderId: 'OR-A', editable }, { expose() {} })
  return { ctx, state }
}

test('专用用料模板可编译', () => {
  const compiled = compileTemplate({ source: descriptor.template.content, filename: 'OrderDedicatedMaterials.vue',
    id: 'dedicated-materials-test', compilerOptions: { bindingMetadata: script.bindings } })
  assert.deepEqual(compiled.errors, [])
})

test('按配件编号登记同名配件，编辑只提交数量和备注，确认移除后清空列表', async () => {
  const received = []
  const { ctx, state } = setup({ api: {
    createDedicatedMaterial: async (...args) => { received.push(args); return result(row) },
    updateDedicatedMaterial: async (...args) => { received.push(args); return result({ ...row, ...args[2] }) },
    deleteDedicatedMaterial: async (...args) => { received.push(args) },
  } })
  await state.load()
  ctx.openEditor()
  await ctx.searchParts(' 金扣 ')
  assert.deepEqual(ctx.partOptions.value.map(option => option.label), ['P001 · 金扣（个）', 'P002 · 金扣（米）'])
  ctx.selectPart('P001', ctx.partOptions.value[0])
  Object.assign(ctx.draft.value, { quantity: 30, note: ' 金色款 ' })
  await ctx.save()
  assert.deepEqual(ctx.rows.value, [row])
  assert.equal(ctx.draft.value, null)

  ctx.openEditor(row)
  ctx.selectPart('P002', { part: sameName })
  assert.equal(ctx.draft.value.part.part_id, 'P001')
  Object.assign(ctx.draft.value, { quantity: 32.125, note: '' })
  await ctx.save()
  assert.deepEqual(ctx.rows.value, [{ ...row, quantity: '32.125', note: null }])
  await ctx.remove(ctx.rows.value[0])
  assert.deepEqual(ctx.rows.value, [])
  assert.deepEqual(received, [
    ['OR-A', { part_id: 'P001', quantity: '30', note: '金色款' }],
    ['OR-A', 12, { quantity: '32.125', note: null }],
    ['OR-A', 12],
  ])
})

test('只读订单保留登记，仅加载列表，不发送写入请求', async () => {
  const { ctx, state } = setup({ editable: false, api: { listDedicatedMaterials: async () => result([row]) } })
  await state.load()
  assert.deepEqual(ctx.rows.value, [row])
  assert.equal(ctx.canEdit.value, false)
  ctx.openEditor(row)
  assert.equal(ctx.draft.value, null)
  await ctx.save()
  await ctx.remove(row)
  assert.equal(ctx.deleteError.value, '')
  assert.equal(ctx.saveError.value, '')
  assert.deepEqual(ctx.rows.value, [row])
})

test('刷新失败保留列表并暂停编辑，保存失败保留草稿供重试', async () => {
  const pending = deferred()
  const { ctx, state } = setup({ api: {
    listDedicatedMaterials: async () => result([row]),
    updateDedicatedMaterial: () => pending.promise,
  } })
  await state.load()
  state.api.listDedicatedMaterials = async () => { throw Error('offline') }
  await ctx.load()
  assert.match(ctx.loadError.value, /加载失败/)
  assert.deepEqual(ctx.rows.value, [row])
  assert.equal(ctx.canEdit.value, false)

  state.api.listDedicatedMaterials = async () => result([row])
  await ctx.load()
  ctx.openEditor(row)
  ctx.draft.value.quantity = 0
  assert.equal(ctx.validDraft.value, false)
  ctx.draft.value.quantity = 31
  const save = ctx.save()
  assert.equal(ctx.busy.value, true)
  ctx.closeEditor()
  assert.equal(ctx.draft.value.quantity, 31)
  pending.reject({ response: { data: { detail: '订单状态已变更' } } })
  await save
  assert.equal(ctx.saveError.value, '订单状态已变更')
  assert.equal(ctx.draft.value.quantity, 31)
  assert.deepEqual(ctx.rows.value, [row])
  assert.deepEqual(state.messages, [])
  assert.equal(ctx.busy.value, false)
})

test('忽略乱序返回和弹窗关闭后的搜索结果', async () => {
  const old = deferred(), latest = deferred(), closing = deferred()
  const { ctx, state } = setup({ api: {
    searchDedicatedMaterialParts: (_, q) => ({ 金扣: old, P002: latest, P001: closing })[q].promise,
  } })
  await state.load()
  ctx.openEditor()
  const earlier = ctx.searchParts('金扣')
  const later = ctx.searchParts(' P002 ')
  latest.resolve(result([sameName])); await later
  old.resolve(result([part, sameName])); await earlier
  assert.deepEqual(ctx.partOptions.value.map(option => option.value), ['P002'])
  const last = ctx.searchParts('P001')
  ctx.closeEditor()
  closing.resolve(result([part])); await last
  assert.deepEqual(ctx.partOptions.value, [])
  assert.equal(ctx.searching.value, false)
})
