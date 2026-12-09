// Fictional, memory-only data. This demo never imports the application's API.
export const materials = [
  { id: 'PJ-0101', name: '小圆环 · 浅金', unit: '个', tier: 'small', art: 'ring' },
  { id: 'PJ-0102', name: '淡水珍珠 · 6 mm', unit: '颗', tier: 'medium', art: 'pearl' },
  { id: 'PJ-0103', name: '法式耳钩 · 浅金', unit: '个', tier: 'medium', art: 'hook' },
  { id: 'PJ-0201', name: '细椭圆链 · 浅金', unit: '米', tier: 'small', art: 'chain' },
  { id: 'PJ-0202', name: '龙虾扣 · 浅金', unit: '个', tier: 'medium', art: 'hook' },
  { id: 'PJ-0301', name: '花片连接件', unit: '个', tier: 'small', art: 'flower' },
  { id: 'PJ-0901', name: '独立包装袋', unit: '个', tier: 'small', art: 'bag' },
]
export const catalog = [
  { key: 'jewelry:SP-0086', id: 'SP-0086', name: '小满 · 珍珠耳环', kind: 'jewelry', unit: '对', art: 'earring', color: 'cream', bom: [{ id: 'PJ-0101', ratio: 4 }, { id: 'PJ-0102', ratio: 2 }, { id: 'PJ-0103', ratio: 2 }] },
  { key: 'jewelry:SP-0124', id: 'SP-0124', name: '流光 · 细链项链', kind: 'jewelry', unit: '条', art: 'necklace', color: 'sage', bom: [{ id: 'PJ-0201', ratio: .45 }, { id: 'PJ-0202', ratio: 1 }, { id: 'PJ-0101', ratio: 2 }] },
  { key: 'part:PJ-0328', id: 'PJ-0328', name: '花语 · 珍珠连接链', kind: 'part', unit: '条', art: 'connector', color: 'blush', bom: [{ id: 'PJ-0301', ratio: 2 }, { id: 'PJ-0102', ratio: 3 }, { id: 'PJ-0101', ratio: 4 }] },
  { key: 'jewelry:SP-0092', id: 'SP-0092', name: '晨露 · 珍珠手链', kind: 'jewelry', unit: '条', art: 'bracelet', color: 'cream', bom: [{ id: 'PJ-0102', ratio: 12 }, { id: 'PJ-0202', ratio: 1 }] },
  { key: 'jewelry:SP-0156', id: 'SP-0156', name: '山茶 · 花片耳坠', kind: 'jewelry', unit: '对', art: 'flower', color: 'blush', bom: [{ id: 'PJ-0301', ratio: 2 }, { id: 'PJ-0103', ratio: 2 }] },
  { key: 'part:PJ-0412', id: 'PJ-0412', name: '星屿 · 延长链', kind: 'part', unit: '条', art: 'chain', color: 'sage', bom: [{ id: 'PJ-0201', ratio: .06 }, { id: 'PJ-0101', ratio: 2 }] },
  { key: 'jewelry:SP-0188', id: 'SP-0188', name: '初见 · 新款吊坠', kind: 'jewelry', unit: '个', art: 'pendant', color: 'cream', bom: [] },
  { key: 'part:PJ-0520', id: 'PJ-0520', name: '双珠 · 手工连接件', kind: 'part', unit: '个', art: 'connector', color: 'blush', bom: [{ id: 'PJ-0102', ratio: 2 }, { id: 'PJ-0101', ratio: 2 }] },
]
export const productFor = key => catalog.find(product => product.key === key)
export const materialFor = id => materials.find(material => material.id === id)
export function filterCatalog({ search = '', kind = 'all', selectedOnly = false, selectedKeys = [] } = {}) {
  const query = search.trim().toLocaleLowerCase()
  return catalog.filter(row => (kind === 'all' || row.kind === kind) &&
    (!query || `${row.id} ${row.name}`.toLocaleLowerCase().includes(query)) &&
    (!selectedOnly || selectedKeys.includes(row.key)))
}
export const positiveInteger = value => value !== '' && value != null && Number.isSafeInteger(Number(value)) && Number(value) > 0
export const positiveQuantity = value => value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) > 0 && Number(value) <= 999999 && Math.abs(Number(value) * 10000 - Math.round(Number(value) * 10000)) < .000001
export const round4 = value => Math.round(value * 10000) / 10000
export function makeOutput(key, qty = 1) {
  if (!productFor(key)) throw Error('Unknown demo output')
  return { key, qty, unit: productFor(key).unit, note: '', overrides: {}, removed: [], extras: [] }
}
export function suggestedQuantity(theoretical, material) {
  const floor = material.tier === 'medium' ? 15 : 50
  const ratio = material.tier === 'medium' ? .01 : .02
  return Math.ceil(theoretical) + Math.ceil(Math.max(floor, round4(theoretical * ratio)))
}
export function materialRows(output) {
  const product = productFor(output.key)
  const rows = product.bom.filter(row => !output.removed.includes(row.id)).map(bom => {
    const material = materialFor(bom.id)
    const theoretical = positiveInteger(output.qty) ? round4(bom.ratio * Number(output.qty)) : null
    const manual = Object.hasOwn(output.overrides, bom.id)
    return { ...material, theoretical, suggested: theoretical == null ? null : suggestedQuantity(theoretical, material), qty: manual ? output.overrides[bom.id] : theoretical, manual, extra: false }
  })
  return [...rows, ...output.extras.map(row => ({ ...materialFor(row.id), ...row, theoretical: null, suggested: null, manual: true, extra: true }))]
}
export function applyOutputDraft(current, drafts) {
  if (drafts.some(row => !positiveInteger(row.qty))) throw Error('产出数量必须是正整数')
  if (new Set(drafts.map(row => row.key)).size !== drafts.length) throw Error('产出不可重复选择')
  return drafts.map(draft => {
    const existing = current.find(row => row.key === draft.key)
    return { ...(existing ? structuredClone(existing) : makeOutput(draft.key)), qty: Number(draft.qty), unit: draft.unit || productFor(draft.key).unit, note: draft.note ?? existing?.note ?? '' }
  })
}
export function byUnit(rows) {
  const groups = new Map()
  for (const row of rows) {
    if (!positiveQuantity(row.qty)) continue
    groups.set(row.unit, round4((groups.get(row.unit) || 0) + Number(row.qty)))
  }
  return [...groups].map(([unit, qty]) => ({ unit, qty }))
}
export function summarize(outputs, extras = []) {
  const rows = [...outputs.flatMap(materialRows), ...extras]
  return { outputs: byUnit(outputs), materials: byUnit(rows), outputKinds: outputs.length, materialKinds: new Set(rows.map(row => row.id)).size, materialLines: rows.length, manualLines: rows.filter(row => row.manual).length, missingBom: outputs.filter(row => !productFor(row.key).bom.length).length }
}
export function validateDraft(supplier, mode, target, outputs, extras) {
  if (!supplier) return '请先选择手工商家'
  if (mode === 'append' && !target) return '请明确选择要追加的待发出手工单'
  if (outputs.some(row => !positiveInteger(row.qty))) return '请检查产出数量，数量必须是正整数'
  const rows = [...outputs.flatMap(materialRows), ...extras]
  if (!rows.length) return '请至少添加一条实际发出的材料'
  if (rows.some(row => !positiveQuantity(row.qty))) return '请检查实际发出数量，须大于 0 且最多四位小数'
  return ''
}
