import { MERCHANTS, PRODUCTS, SOURCES, defaultFilters, filterSources, dateRange, dateError, received, remaining, status, STATUS_LABELS, totalsByUnit, groupSources } from './domain.js'

const $ = selector => document.querySelector(selector)
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const fmt = number => number.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
const merchant = id => MERCHANTS.find(item => item.id === id)
const product = id => PRODUCTS.find(item => item.id === id)
let filters = defaultFilters()
let view = 'merchant'
let openSources = new Set()
let openBatches = new Set()
let collapsedGroups = new Set()

function art(id) {
  const item = product(id)
  return `<span class="product-art ${item.color}" aria-hidden="true">${item.motif}</span>`
}
function quantity(value, unit, className = '') {
  return `<span class="quantity ${className}">${fmt(value)}<small>${esc(unit)}</small></span>`
}
function summaryStatus(item) {
  return item.remaining === 0 ? 'settled' : item.received > 0 ? 'partial' : 'unreceived'
}
function progressMarkup(item) {
  const percent = item.expected ? Math.round(item.received / item.expected * 100) : 0
  const key = summaryStatus(item)
  return `<div class="progress-cell"><div><span class="status ${key}">${STATUS_LABELS[key]}</span><span class="progress-percent">实收 ${percent}%</span></div><progress max="${item.expected || 1}" value="${item.received}" aria-label="实收比例 ${percent}%"></progress></div>`
}
function options(kind) {
  const list = kind === 'merchants' ? MERCHANTS : PRODUCTS
  const query = $(`#${kind}-search`).value.trim().toLocaleLowerCase()
  const matching = list.filter(item => `${item.name} ${item.id}`.toLocaleLowerCase().includes(query))
  $(`#${kind}-options`).innerHTML = matching.map(item => `<label class="option"><input type="checkbox" data-kind="${kind}" value="${item.id}" ${filters[kind].includes(item.id) ? 'checked' : ''}><span>${esc(item.name)}<small>${kind === 'products' ? `${item.id} · ${item.type}` : item.note}</small></span></label>`).join('') || '<p class="no-option">没有匹配项，已选条件仍保留。</p>'
  const selected = list.filter(item => filters[kind].includes(item.id))
  $(`#${kind}-value`).textContent = selected.length ? selected.map(item => item.name).join('、') : kind === 'merchants' ? '全部商家' : '全部饰品 / 组合配件'
  $(`#${kind}-value`).title = $(`#${kind}-value`).textContent
}
function syncFilters() {
  for (const kind of ['merchants', 'products']) options(kind)
  $('#progress').value = filters.progress
  $('#archive').value = filters.archive
  document.querySelectorAll('[data-preset]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.preset === filters.preset)))
  $('#custom-dates').hidden = filters.preset !== 'custom'
  $('#start').value = filters.start
  $('#end').value = filters.end
  const range = filters.preset === 'custom' ? filters : dateRange(filters.preset)
  $('#date-caption').textContent = filters.preset !== 'custom' && range.start ? `${range.start} — ${range.end}` : ''
  const chips = ['merchants', 'products'].flatMap(kind => filters[kind].map(id => `<button class="filter-chip" data-remove-kind="${kind}" data-remove-id="${id}" aria-label="移除${esc(kind === 'merchants' ? merchant(id).name : product(id).name)}筛选">${esc(kind === 'merchants' ? merchant(id).name : product(id).name)} <span>×</span></button>`))
  $('#selected-filters').hidden = !chips.length
  $('#selected-filters').innerHTML = `<span>已选条件</span>${chips.join('')}`
}
function renderMetrics(rows, invalid) {
  const totals = totalsByUnit(rows)
  const metrics = [
    ['expected', '已发出制作', '预期产出，不是材料数量', '↗'],
    ['received', '累计实收', '包含跨月的全部回收', '↙'],
    ['loss', '已确认损耗', '只计明确登记的损耗', '−'],
    ['remaining', '尚未收回', '预期 − 实收 − 损耗', '◷'],
  ]
  $('#metrics').innerHTML = metrics.map(([key, label, caption, icon]) => `<article class="metric metric-${key}"><div class="metric-label">${label}<span>${icon}</span></div><div class="metric-values">${totals.length ? totals.map(total => quantity(total[key], total.unit)).join('') : `<span class="metric-empty">${invalid ? '—' : '0'}</span>`}</div><p>${caption}</p></article>`).join('')
}
function sourceMarkup(source) {
  const show = openBatches.has(source.id)
  const key = status(source)
  return `<article class="source-card"><div class="source-head"><div><button class="source-link" data-order="${source.id}">${source.order} ↗</button><span class="source-id">独立来源 #${source.id.slice(1)}</span>${source.archived ? '<span class="archive-badge">归档</span>' : ''}</div><span class="status ${key}">${STATUS_LABELS[key]}</span></div><div class="source-date">${source.dateKind === 'reference' ? '<span class="reference-badge">单据日期参考</span>' : '发出日期'} ${source.date}</div><div class="source-numbers"><div><small>已发出制作</small>${quantity(source.expected, source.unit)}</div><div><small>累计实收</small>${quantity(received(source), source.unit)}</div><div><small>已确认损耗</small>${quantity(source.loss, source.unit)}</div><div><small>尚未收回</small>${quantity(remaining(source), source.unit, remaining(source) ? 'outstanding' : '')}</div></div><button class="batch-toggle text-button" data-batches="${source.id}" aria-expanded="${show}" aria-controls="batches-${source.id}">${show ? '收起' : '查看'}回收批次 · ${source.receipts.length} 笔 <span>${show ? '⌃' : '⌄'}</span></button><div class="batch-list" id="batches-${source.id}" ${show ? '' : 'hidden'}>${source.receipts.length ? source.receipts.map(batch => `<div class="batch-row"><span>${batch.date}</span><span class="batch-id">${batch.id}</span>${quantity(batch.qty, source.unit)}${batch.date.slice(0, 7) !== source.date.slice(0, 7) ? '<span class="cross-month">跨月回收</span>' : ''}</div>`).join('') : '<p class="no-batches">尚无回收记录，已发出制作任务仍保留在总览中。</p>'}</div></article>`
}
function itemMarkup(item, groupId, index) {
  const token = `${groupId}-${index}`
  const open = openSources.has(item.id)
  const m = merchant(item.merchant), p = product(item.product)
  return `<tr class="item-row"><td><button class="item-toggle" data-item="${esc(item.id)}" aria-expanded="${open}" aria-controls="sources-${token}"><span class="row-chevron">${open ? '⌄' : '›'}</span>${view === 'merchant' ? art(p.id) : `<span class="small-avatar">${m.initials}</span>`}<span class="item-name"><strong>${esc(view === 'merchant' ? p.name : m.name)}</strong><small>${view === 'merchant' ? `${p.id} · ${p.type}` : m.note} <span>· ${item.sources.length} 条来源</span></small></span></button></td><td data-label="已发出制作">${quantity(item.expected, item.unit)}</td><td data-label="累计实收">${quantity(item.received, item.unit)}</td><td data-label="已确认损耗">${quantity(item.loss, item.unit, 'muted')}</td><td data-label="尚未收回">${quantity(item.remaining, item.unit, item.remaining ? 'outstanding' : 'muted')}</td><td class="item-progress" data-label="回收进度">${progressMarkup(item)}</td></tr><tr class="sources-row" ${open ? '' : 'hidden'}><td colspan="6"><div class="source-container" id="sources-${token}"><div class="source-intro">来源明细 <span>同款独立来源不合并 · 回收按来源核对</span></div>${item.sources.map(sourceMarkup).join('')}</div></td></tr>`
}
function renderResults(rows, invalid) {
  const groups = groupSources(rows, view)
  $('#result-count').textContent = invalid ? '—' : `${groups.length} ${view === 'merchant' ? '位商家' : '款产出'}`
  $('#result-caption').textContent = invalid ? '请先完善日期范围，再查看结果。' : `${new Set(rows.map(row => row.merchant)).size} 位商家 · ${new Set(rows.map(row => row.product)).size} 款产出 · ${rows.length} 条制作来源，数量按单位分开统计`
  document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)))
  const allOpen = groups.length > 0 && groups.every(group => !collapsedGroups.has(group.id) && group.items.every(item => openSources.has(item.id)))
  $('#expand-all').textContent = allOpen ? '收起全部来源' : '展开全部来源'
  $('#expand-all').disabled = !groups.length
  $('#result-groups').innerHTML = groups.length ? groups.map(group => {
    const m = view === 'merchant' ? merchant(group.id) : null
    const p = view === 'product' ? product(group.id) : null
    const collapsed = collapsedGroups.has(group.id)
    const pending = group.rows.filter(row => remaining(row) > 0).length
    return `<section class="result-group"><button class="group-head" data-group="${group.id}" aria-expanded="${!collapsed}" aria-controls="group-${group.id}"><span class="group-identity">${m ? `<span class="merchant-avatar">${m.initials}</span>` : art(p.id)}<span><strong>${esc(m ? m.name : p.name)}</strong><small>${m ? `${new Set(group.rows.map(row => row.product)).size} 款产出` : `${p.id} · ${new Set(group.rows.map(row => row.merchant)).size} 位商家`} · ${group.rows.length} 条来源</small></span></span><span class="group-meta"><span class="pending-caption">${pending ? `${pending} 条来源待收齐` : '所有来源已结清'}</span><span>${collapsed ? '⌄' : '⌃'}</span></span></button><div id="group-${group.id}" ${collapsed ? 'hidden' : ''}><table><caption class="sr-only">${esc(m ? m.name : p.name)}产出与回收进度</caption><thead><tr><th>${m ? '产出商品 / 来源' : '制作商家 / 来源'}</th><th>已发出制作</th><th>累计实收</th><th>已确认损耗</th><th>尚未收回</th><th>回收进度</th></tr></thead><tbody>${group.items.map((item, index) => itemMarkup(item, group.id, index)).join('')}</tbody></table></div></section>`
  }).join('') : `<div class="empty-state"><span>⌕</span><h3>${invalid ? '请选择有效的日期范围' : '没有符合条件的产出'}</h3><p>${invalid ? '填写开始、结束日期后，结果会自动更新。' : '可以清除商品选择，或扩大日期、单据范围。'}</p><button class="button" data-reset>重置全部筛选</button></div>`
}
function render() {
  const error = dateError(filters)
  const rows = filterSources(filters)
  syncFilters()
  $('#date-error').hidden = !error
  $('#date-error').textContent = error
  $('#reference-note').hidden = !rows.some(row => row.dateKind === 'reference')
  renderMetrics(rows, !!error)
  renderResults(rows, !!error)
}
function reset() {
  filters = defaultFilters()
  view = 'merchant'
  openSources.clear()
  openBatches.clear()
  collapsedGroups.clear()
  for (const kind of ['merchants', 'products']) {
    $(`#${kind}-search`).value = ''
    $(`#${kind}-select`).open = false
  }
  render()
}
function showOrder(id) {
  const source = SOURCES.find(row => row.id === id)
  $('#source-dialog').innerHTML = `<header><div><div class="eyebrow">DEMO / SOURCE DETAIL</div><h2 id="source-title">${source.order}</h2></div><button class="close-button" data-close="source-dialog" aria-label="关闭来源预览">×</button></header><div class="dialog-body"><p class="dialog-note">这是样例来源预览，不会跳转或修改真实手工单。</p><h3>${merchant(source.merchant).name} · ${product(source.product).name}</h3><p>${source.dateKind === 'reference' ? '单据日期参考（非准确发出日）' : '发出日期'}：${source.date} · 独立来源 #${source.id.slice(1)}</p><div class="source-numbers"><div><small>已发出制作</small>${quantity(source.expected, source.unit)}</div><div><small>累计实收</small>${quantity(received(source), source.unit)}</div><div><small>已确认损耗</small>${quantity(source.loss, source.unit)}</div><div><small>尚未收回</small>${quantity(remaining(source), source.unit)}</div></div><h3>真实回收批次（样例）</h3>${source.receipts.map(batch => `<div class="batch-row"><span>${batch.date}</span><span>${batch.id}</span>${quantity(batch.qty, source.unit)}</div>`).join('') || '<p>尚无回收记录。</p>'}<p>正式接入后，可从这里跳转查看对应手工单和回收单。</p></div>`
  $('#source-dialog').showModal()
}
document.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (button?.dataset.close) $(`#${button.dataset.close}`).close()
  else if (button?.id === 'rules-open') $('#rules').showModal()
  else if (button?.dataset.order) showOrder(button.dataset.order)
  else if (button?.dataset.batches) {
    const id = button.dataset.batches
    openBatches.has(id) ? openBatches.delete(id) : openBatches.add(id)
    // Update inline without replacing the focused control or duplicating dialog IDs.
    const list = button.nextElementSibling
    const open = openBatches.has(id)
    list.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    button.innerHTML = `${open ? '收起' : '查看'}回收批次 · ${SOURCES.find(row => row.id === id).receipts.length} 笔 <span>${open ? '⌃' : '⌄'}</span>`
  } else if (button?.dataset.item) {
    const id = button.dataset.item
    const open = !openSources.has(id)
    open ? openSources.add(id) : openSources.delete(id)
    renderResults(filterSources(filters), !!dateError(filters))
    const replacement = [...document.querySelectorAll('[data-item]')].find(item => item.dataset.item === id)
    replacement?.focus({ preventScroll: true })
  } else if (button?.dataset.group) {
    const id = button.dataset.group
    collapsedGroups.has(id) ? collapsedGroups.delete(id) : collapsedGroups.add(id)
    renderResults(filterSources(filters), !!dateError(filters))
    document.querySelector(`[data-group="${id}"]`)?.focus({ preventScroll: true })
  } else if (button?.dataset.view) {
    view = button.dataset.view
    collapsedGroups.clear()
    render()
  } else if (button?.dataset.preset) {
    if (button.dataset.preset === 'custom' && !filters.start && !filters.end) Object.assign(filters, dateRange('month'))
    filters.preset = button.dataset.preset
    render()
  } else if (button?.dataset.clear) {
    filters[button.dataset.clear] = []
    render()
  } else if (button?.dataset.removeKind) {
    filters[button.dataset.removeKind] = filters[button.dataset.removeKind].filter(id => id !== button.dataset.removeId)
    render()
  } else if (button?.id === 'reset' || button?.hasAttribute('data-reset')) reset()
  else if (button?.dataset.scene) {
    reset()
    if (button.dataset.scene === 'merchant') { filters.merchants = ['afang']; filters.archive = 'all' }
    if (button.dataset.scene === 'products') { filters.products = ['J-1026', 'P-2086']; view = 'product' }
    if (button.dataset.scene === 'lastMonth') {
      filters.preset = 'lastMonth'
      filterSources(filters).forEach(source => openBatches.add(source.id))
      groupSources(filterSources(filters), view).forEach(group => group.items.forEach(item => openSources.add(item.id)))
    }
    render()
  } else if (button?.id === 'expand-all') {
    const groups = groupSources(filterSources(filters), view)
    const allOpen = groups.every(group => !collapsedGroups.has(group.id) && group.items.every(item => openSources.has(item.id)))
    collapsedGroups.clear()
    groups.forEach(group => group.items.forEach(item => allOpen ? openSources.delete(item.id) : openSources.add(item.id)))
    render()
  }
  for (const kind of ['merchants', 'products']) {
    const select = $(`#${kind}-select`)
    if (!select.contains(event.target)) select.open = false
  }
})
document.addEventListener('change', event => {
  const input = event.target
  if (input.dataset.kind) {
    const kind = input.dataset.kind
    filters[kind] = input.checked ? [...new Set([...filters[kind], input.value])] : filters[kind].filter(id => id !== input.value)
    render()
    const replacement = [...$(`#${kind}-options`).querySelectorAll('input')].find(item => item.value === input.value)
    replacement?.focus({ preventScroll: true })
  } else if (['progress', 'archive', 'start', 'end'].includes(input.id)) {
    filters[input.id] = input.value
    render()
  }
})
for (const kind of ['merchants', 'products']) $(`#${kind}-search`).addEventListener('input', () => options(kind))
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  for (const kind of ['merchants', 'products']) {
    const select = $(`#${kind}-select`)
    if (select.open) { select.open = false; select.querySelector('summary').focus() }
  }
})
render()
