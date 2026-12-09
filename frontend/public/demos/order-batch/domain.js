// Standalone fictional data. Never import production code or call business APIs.
export function createState() {
  return {
    historical: false, next: 204,
    lines: [
      { id: 'L1', product: 'P1', name: '珍珠花瓣耳环', code: 'AL-E018', unit: '对', qty: 600, reserved: 100, sent: 100, price: 18, legacy: true },
      { id: 'L2', product: 'P2', name: '蝴蝶结项链', code: 'AL-N032', unit: '条', qty: 400, reserved: 100, sent: 0, price: 26 },
      { id: 'L3', product: 'P3', name: '紫晶串珠手链', code: 'AL-B009', unit: '条', qty: 300, reserved: 300, sent: 0, price: 16 },
      { id: 'L4', product: 'P1', name: '珍珠花瓣耳环', code: 'AL-E018-B', unit: '对', qty: 200, reserved: 0, sent: 0, price: 18 },
      { id: 'L5', product: 'P4', name: '星月吊坠', code: 'AL-P021', unit: '个', qty: 500, reserved: 0, sent: 500, price: 8 },
      { id: 'L6', product: 'P5', name: '贝壳流苏耳环', code: 'AL-E026', unit: '对', qty: 240, reserved: 40, sent: 0, price: 22 },
    ],
    orders: [
      { id: 'HC-0201', supplier: '青禾手作', editable: true },
      { id: 'HC-0202', supplier: '青禾手作', editable: true },
      { id: 'HC-0203', supplier: '拾光工坊', editable: true },
      { id: 'HC-0198', supplier: '青禾手作', editable: false },
    ],
    outputs: [
      { id: 'O1', order: 'HC-0201', product: 'P1', unit: '对', plan: 600, other: 200, allocations: { L1: 100 } },
      { id: 'O2', order: 'HC-0201', product: 'P2', unit: '条', plan: 500, other: 100, allocations: { L2: 100 } },
      { id: 'O3', order: 'HC-0202', product: 'P1', unit: '对', plan: 400, other: 100, allocations: {} },
      { id: 'O4', order: 'HC-0202', product: 'P5', unit: '对', plan: 300, other: 80, allocations: {} },
      { id: 'O5', order: 'HC-0203', product: 'P3', unit: '条', plan: 300, other: 0, allocations: { L3: 300 } },
      { id: 'O6', order: 'HC-0198', product: 'P4', unit: '个', plan: 500, other: 0, allocations: { L5: 500 } },
    ], events: [],
  }
}
export const own = output => Object.values(output.allocations).reduce((a, b) => a + b, 0)
export const capacity = output => output.plan - output.other
export const planned = (state, id) => state.outputs.reduce((sum, o) => sum + (o.allocations[id] || 0), 0)
export const remaining = (state, line) => Math.max(0, line.qty - planned(state, line.id))
export const gap = (state, line) => state.historical ? null : Math.max(0, line.qty - line.sent - line.reserved)
export const visibleLines = (state, filter) => state.lines.filter(line => filter !== 'pending' || gap(state, line) !== 0)
export const eligible = (state, output) => state.lines.filter(l => l.product === output.product && l.unit === output.unit)
export const selectable = (state, output) => state.orders.find(o => o.id === output.order)?.editable && eligible(state, output).length > 0

function quantity(value, positive = false) {
  if (!['string', 'number'].includes(typeof value) || String(value).trim() === '' || !Number.isSafeInteger(Number(value)) || Number(value) < (positive ? 1 : 0) || Number(value) > 999999999) throw Error('数量须为有效整数，制作数量和本单份额须大于 0。')
  return Number(value)
}
function uniqueRows(rows, key) {
  if (!Array.isArray(rows) || !rows.length || new Set(rows.map(r => r[key])).size !== rows.length) throw Error('请选择不重复的明细。')
}
export function arrange(state, draft) {
  uniqueRows(draft.rows, 'lineId')
  const supplier = String(draft.supplier || '').trim()
  if (!supplier) throw Error('请选择手工商家。')
  const target = draft.target ? state.orders.find(o => o.id === draft.target) : null
  if (draft.target && (!target?.editable || target.supplier !== supplier)) throw Error('追加目标须为同一商家的可编辑手工单。')
  const rows = draft.rows.map(row => {
    const line = state.lines.find(l => l.id === row.lineId)
    if (!line) throw Error('订单明细不存在。')
    const plan = quantity(row.plan, true), share = quantity(row.share, true)
    if (share > plan || share > remaining(state, line)) throw Error(`${line.code}：本单份额不得超过制作数量或本行未安排量。`)
    if (line.legacy && !draft.reviewed) throw Error('请先确认已核对旧加工记录及现有库存。')
    return { line, plan, share }
  })
  // Validate the complete batch before committing any changes.
  const id = target?.id || `HC-${String(state.next).padStart(4, '0')}`
  const outputs = rows.map((r, i) => ({ id: `N${state.next}-${state.outputs.length + i}`, order: id, product: r.line.product, unit: r.line.unit, plan: r.plan, other: 0, allocations: { [r.line.id]: r.share } }))
  if (!target) { state.orders.push({ id, supplier, editable: true }); state.next++ }
  state.outputs.push(...outputs)
  state.events.unshift(`${id} · ${target ? '追加' : '新建'} ${rows.length} 个独立产出`)
  return id
}
export function allocate(state, rows) {
  uniqueRows(rows, 'outputId')
  const replacements = new Map(rows.map(row => {
    const output = state.outputs.find(o => o.id === row.outputId)
    if (!output || !selectable(state, output)) throw Error('所选产出不存在或不可编辑。')
    const matches = eligible(state, output), allocations = {}
    for (const [id, value] of Object.entries(row.allocations)) {
      if (!matches.some(l => l.id === id)) throw Error('产出与订单明细或单位不匹配。')
      allocations[id] = quantity(value)
    }
    const total = Object.values(allocations).reduce((a, b) => a + b, 0)
    if (total > capacity(output)) throw Error(`${output.order} / ${output.id}：超过可供本单分配的数量。`)
    return [output.id, allocations]
  }))
  for (const line of state.lines) {
    const total = state.outputs.reduce((sum, output) => sum + ((replacements.get(output.id) || output.allocations)[line.id] || 0), 0)
    if (total > line.qty) throw Error(`${line.code}（${line.id}）：分配后合计超过本行订购数量。`)
  }
  for (const output of state.outputs) if (replacements.has(output.id)) output.allocations = replacements.get(output.id)
  state.events.unshift(`统一保存 ${rows.length} 个产出的本单分配 · 其他客户份额不变`)
}
