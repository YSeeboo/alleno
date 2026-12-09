// Isolated, fictional fixtures. Dates are fixed so this design stays reproducible.
export const TODAY = '2026-11-22'
export const MERCHANTS = [
  { id: 'afang', name: '阿芳手工', initials: '芳', note: '串珠 · 饰品组装' },
  { id: 'lin', name: '林姐工坊', initials: '林', note: '耳饰 · 精细组装' },
  { id: 'chen', name: '陈师傅手工', initials: '陈', note: '组合配件 · 绕线' },
]
export const PRODUCTS = [
  { id: 'J-1026', name: '珍珠花语耳环', type: '饰品', color: 'pearl', motif: '❀' },
  { id: 'J-1038', name: '琥珀流苏项链', type: '饰品', color: 'amber', motif: '♧' },
  { id: 'J-1052', name: '海蓝石手链', type: '饰品', color: 'blue', motif: '◇' },
  { id: 'P-2086', name: '珍珠绕线花片', type: '组合配件', color: 'pink', motif: '✿' },
]
const receipt = (id, date, qty) => ({ id, date, qty })
export const SOURCES = [
  { id: 's1', order: 'HC-DEMO-021', merchant: 'afang', product: 'J-1026', unit: '对', date: '2026-11-03', dateKind: 'actual', expected: 300, loss: 5, archived: false, dispatched: true, receipts: [receipt('HR-DEMO-031', '2026-11-10', 120), receipt('HR-DEMO-037', '2026-11-19', 80)] },
  { id: 's2', order: 'HC-DEMO-026', merchant: 'afang', product: 'J-1026', unit: '对', date: '2026-11-18', dateKind: 'actual', expected: 200, loss: 0, archived: false, dispatched: true, receipts: [] },
  { id: 's3', order: 'HC-DEMO-018', merchant: 'afang', product: 'J-1038', unit: '条', date: '2026-10-23', dateKind: 'actual', expected: 150, loss: 3, archived: false, dispatched: true, receipts: [receipt('HR-DEMO-029', '2026-10-30', 60), receipt('HR-DEMO-035', '2026-11-12', 87)] },
  { id: 's4', order: 'HC-DEMO-024', merchant: 'lin', product: 'J-1026', unit: '对', date: '2026-11-12', dateKind: 'actual', expected: 240, loss: 0, archived: false, dispatched: true, receipts: [receipt('HR-DEMO-038', '2026-11-20', 180)] },
  { id: 's5', order: 'HC-DEMO-027', merchant: 'lin', product: 'J-1052', unit: '条', date: '2026-11-19', dateKind: 'actual', expected: 180, loss: 0, archived: false, dispatched: true, receipts: [] },
  { id: 's6', order: 'HC-DEMO-019', merchant: 'chen', product: 'P-2086', unit: '个', date: '2026-10-28', dateKind: 'actual', expected: 1000, loss: 20, archived: false, dispatched: true, receipts: [receipt('HR-DEMO-030', '2026-11-02', 500), receipt('HR-DEMO-036', '2026-11-16', 300)] },
  { id: 's7', order: 'HC-DEMO-025', merchant: 'chen', product: 'P-2086', unit: '个', date: '2026-11-16', dateKind: 'actual', expected: 600, loss: 0, archived: false, dispatched: true, receipts: [] },
  { id: 's8', order: 'HC-DEMO-023', merchant: 'chen', product: 'J-1026', unit: '只', date: '2026-11-08', dateKind: 'actual', expected: 120, loss: 0, archived: false, dispatched: true, receipts: [receipt('HR-DEMO-034', '2026-11-18', 120)] },
  { id: 's9', order: 'HC-DEMO-006', merchant: 'afang', product: 'J-1052', unit: '条', date: '2026-08-07', dateKind: 'reference', expected: 100, loss: 2, archived: true, dispatched: true, receipts: [receipt('HR-DEMO-008', '2026-08-22', 98)] },
  { id: 's10', order: 'HC-DEMO-007', merchant: 'lin', product: 'J-1026', unit: '对', date: '2026-08-12', dateKind: 'reference', expected: 80, loss: 0, archived: true, dispatched: true, receipts: [] },
  { id: 's11', order: 'HC-DEMO-DRAFT', merchant: 'afang', product: 'J-1026', unit: '对', date: '2026-11-22', dateKind: 'actual', expected: 999, loss: 0, archived: false, dispatched: false, receipts: [] },
]
export const defaultFilters = () => ({ merchants: [], products: [], preset: 'all', start: '', end: '', progress: 'all', archive: 'normal' })
export const received = row => row.receipts.reduce((sum, batch) => sum + batch.qty, 0)
export const remaining = row => Math.max(row.expected - received(row) - row.loss, 0)
export const status = row => remaining(row) === 0 ? 'settled' : received(row) > 0 ? 'partial' : 'unreceived'
export const STATUS_LABELS = { settled: '已结清', partial: '部分收回', unreceived: '尚未收回' }
export function dateRange(preset, today = TODAY) {
  const date = new Date(`${today}T00:00:00Z`)
  const iso = d => d.toISOString().slice(0, 10)
  const year = date.getUTCFullYear(), month = date.getUTCMonth()
  if (preset === 'month') return { start: iso(new Date(Date.UTC(year, month, 1))), end: iso(new Date(Date.UTC(year, month + 1, 0))) }
  if (preset === 'lastMonth') return { start: iso(new Date(Date.UTC(year, month - 1, 1))), end: iso(new Date(Date.UTC(year, month, 0))) }
  if (preset === 'week') {
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
    const start = iso(date)
    date.setUTCDate(date.getUTCDate() + 6)
    return { start, end: iso(date) }
  }
  return { start: '', end: '' }
}
export function dateError(filters) {
  if (filters.preset !== 'custom') return ''
  if (!filters.start || !filters.end) return '请选择完整的发出日期范围。'
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  if (!valid(filters.start) || !valid(filters.end)) return '请选择有效日期。'
  return filters.start > filters.end ? '开始日期不能晚于结束日期。' : ''
}
export function filterSources(filters, rows = SOURCES) {
  if (dateError(filters)) return []
  const { start, end } = filters.preset === 'custom' ? filters : dateRange(filters.preset)
  return rows.filter(row => row.dispatched
    && (!filters.merchants.length || filters.merchants.includes(row.merchant))
    && (!filters.products.length || filters.products.includes(row.product))
    && (filters.archive === 'all' || row.archived === (filters.archive === 'archived'))
    && (!start || row.date >= start) && (!end || row.date <= end)
    && (filters.progress === 'all' || status(row) === filters.progress))
}
export function totalsByUnit(rows) {
  const units = new Map()
  for (const row of rows) {
    if (!units.has(row.unit)) units.set(row.unit, { unit: row.unit, expected: 0, received: 0, loss: 0, remaining: 0 })
    const total = units.get(row.unit)
    total.expected += row.expected
    total.received += received(row)
    total.loss += row.loss
    total.remaining += remaining(row)
  }
  return [...units.values()]
}
export function groupSources(rows, view = 'merchant') {
  const groups = new Map()
  for (const source of rows) {
    const id = view === 'merchant' ? source.merchant : source.product
    if (!groups.has(id)) groups.set(id, { id, rows: [], items: [] })
    groups.get(id).rows.push(source)
  }
  for (const group of groups.values()) {
    const items = new Map()
    for (const row of group.rows) {
      const id = JSON.stringify([row.merchant, row.product, row.unit])
      if (!items.has(id)) items.set(id, { id, merchant: row.merchant, product: row.product, unit: row.unit, sources: [] })
      items.get(id).sources.push(row)
    }
    group.items = [...items.values()].map(item => ({ ...item, ...totalsByUnit(item.sources)[0] }))
  }
  return [...groups.values()]
}
