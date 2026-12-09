import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createRenderer, h } from 'vue'

const source = readFileSync(new URL('../src/components/fulfillment/ProductionAllocationCell.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'allocation-cell', inlineTemplate: true })
const url = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
const Cell = (await import(url(script.content
  .replaceAll(/from ['"]vue['"]/g, `from ${JSON.stringify(import.meta.resolve('vue'))}`)
  .replace(/import \{ NButton \} from 'naive-ui'/, `import { h } from ${JSON.stringify(import.meta.resolve('vue'))};
    const NButton = { render() { return h('button', null, this.$slots.default()) } }`)
  .replace(/from ['"]@\/utils\/productionAllocation['"]/, `from ${JSON.stringify(new URL('../src/utils/productionAllocation.js', import.meta.url).href)}`)))).default

function mount(props) {
  const node = (tag, text = '') => ({ tag, text, attrs: {}, children: [] })
  const root = node('root')
  const events = []
  const renderer = createRenderer({
    createElement: tag => node(tag), createText: text => node('#text', text), createComment: () => node('#comment'),
    insert(el, parent, anchor) {
      el.parent = parent
      const i = anchor ? parent.children.indexOf(anchor) : -1
      if (i === -1) parent.children.push(el)
      else parent.children.splice(i, 0, el)
    },
    setElementText(el, text) { el.text = text },
    patchProp(el, name, _old, value) { el.attrs[name] = value },
  })
  const app = renderer.createApp({ render: () => h(Cell, {
    sourceType: 'handcraft', ...props,
    onAllocate: () => events.push('allocate'), onConvert: link => events.push(link),
  }) })
  app.component('router-link', { props: ['to'], render() { return h('a', { href: this.to.path + this.to.hash }, this.$slots.default()) } })
  app.mount(root)
  const flatten = el => [el, ...el.children.flatMap(flatten)]
  return { nodes: flatten(root), events }
}

test('份额按订单合计，显示剩余量且能打开分配', () => {
  const { nodes, events } = mount({ canEdit: true, source: { unit: '米', public_unallocated: 30.7, allocations: [
    { order_id: 'OR/A', quantity: '0.1' }, { order_id: 'OR/A', quantity: '0.2' }, { order_id: 'OR-B', quantity: 69 },
  ] } })
  assert.deepEqual(nodes.filter(el => el.tag === 'a').map(el => el.attrs.href), [
    '/orders/OR%2FA/production#handcraft-production', '/orders/OR-B/production#handcraft-production',
  ])
  const text = nodes.map(el => el.text).join(' ')
  for (const label of ['0.3 米', '69 米', '未分配 30.7 米']) assert.ok(text.includes(label))
  nodes.find(el => el.tag === 'button').attrs.onClick()
  assert.deepEqual(events, ['allocate'])
})

test('旧整行关联只显示历史，不猜数量；可转换时发出对应历史 ID', () => {
  const link = { order_id: 'OR-A', link_id: 12, can_convert: true }
  const source = { legacy_claim: true, legacy_order_links: [link], public_unallocated: null, unit: '个' }
  const readOnly = mount({ source, canEdit: false }).nodes
  assert.ok(readOnly.some(el => el.text === '旧整行关联'))
  assert.ok(!readOnly.some(el => el.tag === 'button' || el.text.startsWith('未分配')))
  const { nodes, events } = mount({ source, canEdit: true })
  nodes.find(el => el.tag === 'button').attrs.onClick()
  assert.deepEqual(events, [link])
  assert.ok(!mount({ source: { ...source, legacy_order_links: [{ ...link, can_convert: false }] }, canEdit: true }).nodes.some(el => el.tag === 'button'))
})
