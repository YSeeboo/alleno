export const matchingLines = (lines, source) => lines.filter(line =>
  line.product_type === source.product_type && line.product_id === source.product_id)

export const productionDemandLines = data => [...(data?.lines || []), ...(data?.materials || [])]
export const allocationMatchesLine = (row, line) => row.order_item_id === (line.order_item_id || line.id) &&
  (row.material_part_id || null) === (line.material_part_id || null)

export const ownQuantity = (source, orderId) => (source.allocations || [])
  .filter(row => row.order_id === orderId).reduce((sum, row) => sum + Number(row.quantity), 0)

export function receiptCheckNotices(source, orderId) {
  const check = source.receipt_check
  if (!check) return []
  const notices = []
  const qty = value => `${Number(value)}${source.unit ? ` ${source.unit}` : ''}`
  if (Number(check.pending_receipt) > 0) {
    notices.push({ text: `待回收 ${qty(check.pending_receipt)}`, warning: false })
  } else if (check.pending_receipt != null && Number(source.loss) > 0) {
    notices.push({ text: '有损耗，待加工单结清', warning: false })
  }
  const short = Number(check.production_shortfall) > 0
  if (short) notices.push({ text: `已结清 · 整条少收 ${qty(check.production_shortfall)}`, warning: true })
  if (Number(check.customer_shortfall) > 0) {
    const ownOnly = check.customer_order_count === 1 && ownQuantity(source, orderId) > 0
    notices.push({ warning: true, text: ownOnly ? `本单从此来源少 ${qty(check.customer_shortfall)}，请核对备货`
      : check.customer_order_count > 1 ? `全部客户安排合计差 ${qty(check.customer_shortfall)}，待人工核对归属`
        : `客户安排差 ${qty(check.customer_shortfall)}，未计为本单缺口` })
  } else if (short && check.customer_shortfall == null) {
    notices.push({ text: '客户安排暂无法比较，请先核对归属或单位', warning: true })
  } else if (short && check.customer_order_count > 0) {
    notices.push({ text: '实收数量仍够覆盖已安排的客户份额', warning: false })
  }
  return notices
}

export function orderShareRows(allocations = []) {
  const totals = new Map()
  for (const row of allocations) {
    totals.set(row.order_id, (totals.get(row.order_id) || 0) + Math.round(Number(row.quantity) * 10000))
  }
  return Array.from(totals, ([orderId, qty]) => ({ orderId, quantity: qty / 10000 }))
}

export const associatedSources = (sources, type, orderId) => sources.filter(source =>
  source.source_type === type && (type !== 'handcraft' || ownQuantity(source, orderId) > 0 ||
    (source.linked_order_ids || []).includes(orderId) || source.legacy_conversions?.some(row => row.order_id === orderId)))

export function productionTrackingGroups(sources, orderId) {
  const groups = new Map()
  for (const source of sources) {
    const shares = (source.allocations || []).filter(row => row.order_id === orderId && Number(row.quantity) > 0)
    const linked = source.linked_order_ids?.includes(orderId)
    const converted = source.legacy_conversions?.some(row => row.order_id === orderId)
    if (!shares.length && !linked && !converted) continue

    const target = `${source.source_type}:${source.production_order_id}`
    if (!groups.has(target)) groups.set(target, { key: target, order: source, outputs: [] })
    const notices = shares.length || linked ? receiptCheckNotices(source, orderId) : []
    const warnings = notices.filter(item => item.warning).map(item => item.text)
    if (linked || (shares.length && source.legacy_claim)) warnings.push('归属待核对 · 存在旧关联记录')
    if ((shares.length || linked) && source.unit_mismatch) warnings.push('单位不一致，不自动换算')
    const purposes = shares.map(row => row.material_part_id ? '配件备料' : '商品制作')
    if (!purposes.length && source.product_type === 'jewelry') purposes.push('商品制作')

    groups.get(target).outputs.push({
      source, warnings,
      note: linked ? '旧关联 · 未核算份额' : converted ? '旧关联已转换 · 当前无份额' : '',
      planned: shares.length ? orderShareRows(shares)[0].quantity : null,
      purposes: [...new Set(purposes)],
      receiptNote: source.receipt_check?.pending_receipt != null && Number(source.receipt_check.pending_receipt) === 0
        ? notices.find(item => !item.warning)?.text : '',
    })
  }
  return [...groups.values()].sort((a, b) => b.order.production_order_id.localeCompare(a.order.production_order_id, 'en', { numeric: true }))
}

export function platingTargetMismatch(lines, source) {
  if (!source.product_id || matchingLines(lines, source).length) return ''
  const requiredPartIds = [...new Set(lines.filter(row => row.product_type === 'part').map(row => row.product_id))]
  const expected = requiredPartIds.length ? `本单需要 ${requiredPartIds.join('、')}` : '本单没有对应的配件需求'
  return `目标配件编号不符：${source.product_id}；${expected}`
}

export const handcraftLinkSources = sources => sources.filter(source =>
  source.source_type === 'handcraft' && !source.archived && ['pending', 'processing'].includes(source.status))

// Suggest only unmet demand and unclaimed production capacity. Repeated product
// lines remain independent, and existing shares are preserved when adjusting.
export function sourceQuantities(lines, source, suggest = false) {
  let remaining = Math.max(0, Number(source.public_unallocated || 0))
  const hasOwnShare = matchingLines(lines, source).some(line =>
    (source.allocations || []).some(row => allocationMatchesLine(row, line) && Number(row.quantity) > 0))
  return Object.fromEntries(matchingLines(lines, source).map(line => {
    const own = Number((source.allocations || []).find(row => allocationMatchesLine(row, line))?.quantity || 0)
    let quantity = own
    if (suggest && !hasOwnShare && !line.legacy_claim && !source.legacy_claim && !source.unit_mismatch) {
      let extra = Math.min(remaining, Math.max(0, Number(line.quantity) - Number(line.allocated || 0)))
      if (source.source_type === 'handcraft' || !line.material_part_id) extra = Math.floor(extra)
      else extra = Math.floor(extra * 10000 + 1e-7) / 10000
      quantity += extra
      remaining -= extra
    }
    return [line.id, quantity]
  }))
}

export const allocationPayload = (lines, source, quantities) => ({
  source_type: source.source_type,
  source_item_id: source.source_item_id,
  revision: source.revision,
  allocations: matchingLines(lines, source).map(line => {
    const quantity = quantities[line.id]
    const fractional = !!line.material_part_id && source.source_type === 'plating'
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0 ||
        (fractional ? Math.abs(quantity * 10000 - Math.round(quantity * 10000)) > 1e-7 : !Number.isSafeInteger(quantity))) {
      if (fractional) throw new Error('配件安排请填写最多四位小数的非负数')
      throw new Error('请填写非负整数，填 0 可取消本项安排')
    }
    return { order_item_id: line.order_item_id || line.id, quantity,
      ...(line.material_part_id ? { material_part_id: line.material_part_id, demand_revision: line.demand_revision } : {}) }
  }),
})

// Drafts are replacement shares for selected outputs only. Totals include all
// unselected production, and direct/BOM demand identities stay independent.
export function allocationBatchReview(lines, sources, drafts, orderId) {
  const sourceRows = sources.map(source => {
    const quantities = drafts[source.source_item_id] || {}
    const values = matchingLines(lines, source).map(line => quantities[line.id])
    const total = values.reduce((n, v) => n + Math.round(Number(v || 0) * 10000), 0) / 10000
    const limit = Math.round((Number(source.planned) - Number(source.allocated) + ownQuantity(source, orderId)) * 10000) / 10000
    return { source, total, limit, invalid: values.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0) || total > limit }
  })
  const lineRows = lines.filter(line => sources.some(source => matchingLines([line], source).length)).map(line => {
    const old = sources.reduce((n, source) => n + (source.allocations || []).filter(row => row.order_id === orderId && allocationMatchesLine(row, line)).reduce((n, row) => n + Number(row.quantity), 0), 0)
    const next = sources.filter(source => matchingLines([line], source).length).reduce((n, source) => n + Number(drafts[source.source_item_id]?.[line.id] || 0), 0)
    const total = Math.round((Number(line.allocated || 0) - old + next) * 10000) / 10000
    return { line, total, limit: Number(line.quantity), invalid: total > Number(line.quantity) && next > 0 }
  })
  return { sources: sourceRows, lines: lineRows }
}

export function allocationBatchPayload(lines, sources, drafts, orderId) {
  if (!sources.length || sources.length > 100 || new Set(sources.map(s => `${s.source_type}:${s.source_item_id}`)).size !== sources.length) throw new Error('请选择 1 至 100 个不重复的产出')
  const payloads = sources.map(source => {
    if (source.archived || !['pending', 'processing'].includes(source.status) || source.legacy_claim) throw new Error('已归档、已结清或旧归属冲突的产出不可分配')
    const payload = allocationPayload(lines, source, drafts[source.source_item_id] || {})
    if (payload.allocations.some(r => r.quantity > 0) && source.unit_mismatch) throw new Error('单位不一致，不自动换算')
    if (matchingLines(lines, source).some(line => line.legacy_claim && Number(drafts[source.source_item_id]?.[line.id]) > 0)) throw new Error('订单明细旧归属待核对')
    return payload
  })
  const review = allocationBatchReview(lines, sources, drafts, orderId)
  if (review.sources.some(r => r.invalid)) throw new Error('所选产出分配后总量超过可分配容量，请核对同款各行合计')
  if (review.lines.some(r => r.invalid)) throw new Error('分配后合计超过本单明细需求（含未选产出），整批未保存')
  return payloads
}
