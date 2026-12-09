// Fictional, in-memory design fixtures. No API, storage or real business data.
export const outputs = [
  { id: 'o1', supplier: '阿芳手工坊', name: '巴洛克珍珠项链', spec: '淡水珍珠 · 14K 金色', sku: 'SP-DEMO-0101', kind: '饰品', art: 'pearl', order: 'HC-DEMO-028', code: 'AF028', date: '2026-11-18', sent: 200, received: 80, loss: 0, unit: '条' },
  { id: 'o2', supplier: '阿芳手工坊', name: '复古桃心耳钉', spec: '拉丝金 · 一对装', sku: 'SP-DEMO-0102', kind: '饰品', art: 'heart', order: 'HC-DEMO-028', code: 'AF028', date: '2026-11-18', sent: 150, received: 50, loss: 0, unit: '对' },
  { id: 'o3', supplier: '阿芳手工坊', name: '巴洛克珍珠项链', spec: '淡水珍珠 · 14K 金色', sku: 'SP-DEMO-0101', kind: '饰品', art: 'pearl', order: 'HC-DEMO-031', code: 'AF031', date: '2026-11-22', sent: 300, received: 0, loss: 0, unit: '条' },
  { id: 'o4', supplier: '阿芳手工坊', name: '三珠链节', spec: '手工串珠 · 金色', sku: 'PJ-DEMO-0201', kind: '产出配件', art: 'chain', order: 'HC-DEMO-031', code: 'AF031', date: '2026-11-22', sent: 500, received: 200, loss: 5, unit: '个' },
  { id: 'o5', supplier: '阿芳手工坊', name: '琥珀水滴吊坠', spec: '茶晶色 · 金色包边', sku: 'SP-DEMO-0103', kind: '饰品', art: 'drop', order: 'HC-DEMO-024', code: 'AF024', date: '2026-11-12', sent: 100, received: 98, loss: 2, unit: '个' },
  { id: 'o6', supplier: '小林工作室', name: '复古桃心耳钉', spec: '拉丝金 · 一对装', sku: 'SP-DEMO-0102', kind: '饰品', art: 'heart', order: 'HC-DEMO-033', code: 'XL033', date: '2026-11-23', sent: 200, received: 0, loss: 0, unit: '对' },
]
export const materials = [
  { id: 'm1', supplier: '阿芳手工坊', name: '淡水珍珠 · 6 mm', sku: 'PJ-DEMO-0301', order: 'HC-DEMO-028', code: 'AF028', balance: 45, unit: '个' },
  { id: 'm2', supplier: '阿芳手工坊', name: '包金线 · 0.3 mm', sku: 'PJ-DEMO-0302', order: 'HC-DEMO-031', code: 'AF031', balance: 8.5, unit: '米' },
  { id: 'm3', supplier: '阿芳手工坊', name: '耳堵 · 金色', sku: 'PJ-DEMO-0303', order: 'HC-DEMO-028', code: 'AF028', balance: 0, unit: '个' },
  { id: 'm4', supplier: '小林工作室', name: '耳堵 · 金色', sku: 'PJ-DEMO-0303', order: 'HC-DEMO-033', code: 'XL033', balance: 60, unit: '个' },
]
export const balance = row => Math.max(row.sent - row.received - row.loss, 0)
export function scoped(rows, supplier, code = '') {
  return rows.filter(r => r.supplier === supplier && (!code || r.code === code))
}
export function visibleOutputs(state) {
  const keyword = state.search.trim().toLowerCase()
  return scoped(outputs, state.supplier, state.code).filter(r =>
    (!keyword || `${r.name} ${r.sku} ${r.order}`.toLowerCase().includes(keyword)) &&
    (!state.date || r.date === state.date) &&
    (state.filter !== 'remaining' || balance(r) > 0) &&
    (state.filter !== 'selected' || !!state.selected[r.id]))
}
export function validateLine(line, material = false) {
  const qty = Number(line.qty)
  if (!Number.isFinite(qty) || qty <= 0 || (!material && !Number.isSafeInteger(qty)) || (material && Math.abs(qty * 1e4 - Math.round(qty * 1e4)) > 1e-7)) return material ? '退料数量须大于 0，最多 4 位小数' : '产出数量须为大于 0 的整数'
  if (!material && line.price !== '' && (!Number.isFinite(Number(line.price)) || Number(line.price) < 0 || !/^\d+(\.\d{1,7})?$/.test(String(line.price)))) return '单价须为非负数，最多 7 位小数'
  if (!material && line.weight !== '' && (!Number.isFinite(Number(line.weight)) || Number(line.weight) < 0)) return '重量须为非负数'
  return ''
}
// Money is rounded once at the receipt boundary. Unfilled prices remain unknown, not free.
export function totals(state) {
  const rows = scoped(outputs, state.supplier, state.code).filter(r => state.selected[r.id])
  const units = {}; let amount = 0; let unpriced = 0; let over = 0
  for (const r of rows) {
    const line = state.selected[r.id]; const qty = Number(line.qty) || 0
    units[r.unit] = (units[r.unit] || 0) + qty
    if (line.price === '') unpriced++
    else amount += qty * (Number(line.price) || 0)
    if (qty > balance(r)) over++
  }
  return { rows, units, amount: Math.round((amount + Number.EPSILON) * 100) / 100, unpriced, over }
}
