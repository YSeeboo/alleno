import * as D from './domain.js'

let state = D.createState()
const ui = { filter: 'all', lines: new Set(), outputs: new Set(), supplier: '', keyword: '', closed: new Set(), tab: location.hash === '#production' ? 'production' : 'details' }
const app = document.querySelector('#app'), modal = document.querySelector('#modal')
let draft = null, returnFocus = null, timer
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const tag = (text, color = '') => `<span class="tag ${color}">${esc(text)}</span>`
const sub = text => `<span class="sub">${esc(text)}</span>`
const button = (text, action, cls = '', extra = '') => `<button type="button" class="${cls}" data-action="${action}" ${extra}>${text}</button>`
const check = (kind, id, checked, label, disabled = false) => `<input type="checkbox" data-check="${kind}" data-id="${id}" aria-label="${esc(label)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>`
const table = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
const product = line => `<div class="product"><span class="product-mark p${Number(line.product.slice(1)) % 3}" aria-hidden="true">${['✧', '❀', '♧'][Number(line.product.slice(1)) % 3]}</span><div><strong>${esc(line.name)}</strong>${sub(`${line.code} · 明细 ${line.id}`)}</div></div>`
const total = () => state.lines.reduce((n, l) => n + l.qty * l.price, 0).toLocaleString('zh-CN')

function section(id, title, count, body, actions = '', warning = '') {
  const open = !ui.closed.has(id)
  return `<section class="card ${id === 'history' ? 'history' : ''}" id="section-${id}" tabindex="-1"><header class="card-head ${open ? '' : 'closed'}"><div class="legend">${button(`<span class="chevron" aria-hidden="true">›</span><h2>${title}</h2><span class="count">${count}</span>`, 'collapse', 'section-toggle', `data-id="${id}" aria-expanded="${open}" aria-controls="body-${id}"`)}${warning}</div><div class="actions">${actions}</div></header><div id="body-${id}" ${open ? '' : 'hidden'}>${body}</div></section>`
}
function render() {
  app.innerHTML = `<aside class="sidebar"><div class="brand">ALLENOP</div><div class="nav"><div class="nav-item inert">▦　进度看板</div><div class="nav-item inert">◷　仪表盘</div><div class="nav-label">基础资料</div><div class="nav-item inert">◇　配件管理</div><div class="nav-item inert">✧　饰品管理</div><div class="nav-label">生产</div><div class="nav-item active">▤　订单管理</div><div class="nav-item inert">▧　库存备货</div><div class="nav-item inert">↗　出货管理</div><div class="nav-item inert">◈　电镀管理</div><div class="nav-item inert">♧　手工管理</div></div><div class="side-user"><span class="avatar">演</span><div>演示工作区<small>虚构数据 · 非真实账号</small></div></div></aside>
    <main id="main"><div class="mobile-brand">ALLENOP</div><div class="demo-notice">${tag('订单优化 Demo', 'green')}<span>虚构数据 · 不连接业务系统 · 刷新重置</span>${button('重置演示', 'reset', 'text')}</div>
    <header class="heading"><div class="breadcrumb">生产 / 订单管理 / OR-DEMO-1042</div><div class="title-row"><h1>OR-DEMO-1042 <span>/ 晴物饰品</span></h1>${tag('生产中', 'green')}</div></header>
    <div class="toolbar"><span class="muted">创建于 2026-11-20　·　交货日期 2026-12-15</span></div>
    <nav class="tabs" aria-label="订单工作区"><button data-action="tab" data-id="details" aria-current="${ui.tab === 'details' ? 'page' : 'false'}" aria-pressed="${ui.tab === 'details'}">商品明细</button><button data-action="tab" data-id="production" aria-current="${ui.tab === 'production' ? 'page' : 'false'}" aria-pressed="${ui.tab === 'production'}">生产安排</button></nav>
    ${ui.tab === 'details' ? detailsPage() : productionPage()}</main>`
  syncSelections()
}
function detailsPage() {
  const pending = state.lines.filter(l => D.gap(state, l) !== null && D.gap(state, l) !== 0).length
  return `<div class="stats"><div class="stat"><span>订单总额</span><strong class="green">¥${total()}</strong></div><div class="stat"><span>商品明细</span><strong>6 <small>项 · 同款明细独立</small></strong></div><div class="stat"><span>尚待备货</span><strong>${state.historical ? '待核对' : pending + ' <small>项</small>'}</strong></div><div class="stat"><span>已全部出货</span><strong>1 <small>/ 6 项</small></strong></div></div>
    <div class="alert intro">新增筛选只影响下方商品列表，不改变订单总额或状态。<p>「尚待备货」按现有口径：订购 − 已出货 − 已预留；不等于还需制作数量。</p></div>
    <section class="card"><div class="card-head"><h2>商品明细</h2><div class="segmented" aria-label="商品筛选">${button(`全部 <b>6</b>`, 'filter', ui.filter === 'all' ? 'active' : '', 'data-id="all"')}${button(`尚待备货 <b>${state.historical ? '待核对' : pending}</b>`, 'filter', ui.filter === 'pending' ? 'active' : '', 'data-id="pending"')}</div></div>
    ${state.historical ? '<div class="card-body"><div class="alert warning">历史实发尚未核实：尚待备货数量未知，保留显示全部待核对行，不把未知数量当作 0。</div></div>' : ''}
    ${table(['商品 / 客户货号', '订购数量', '单价', '已出货', '已预留', '尚待备货'], D.visibleLines(state, ui.filter).map(l => `<tr data-line="${l.id}"><td>${product(l)}</td><td>${l.qty} ${l.unit}</td><td>¥${l.price.toFixed(2)}</td><td>${state.historical ? '待核对' : l.sent}</td><td>${state.historical ? '待核对' : l.reserved}</td><td><strong class="${D.gap(state, l) ? 'number' : 'muted'}">${D.gap(state, l) ?? '待核对'}</strong>${sub(l.unit)}</td></tr>`))}
    <div class="card-foot">当前显示 ${D.visibleLines(state, ui.filter).length} / 6 项 · 订单总额 ¥${total()}（不随筛选变化）</div></section>
    <div class="toolbar">${button('切换为历史待核对示例', 'historical', 'text')}<span class="muted">${state.historical ? '正在展示未知缺口；再次点击恢复正常示例。' : '可查看旧订单的未知数量如何处理。'}</span></div>`
}
function productionPage() {
  const available = state.lines.filter(l => D.remaining(state, l) > 0)
  const demand = `<div class="section-tools"><span class="muted">勾选多款商品，统一选择同一商家，新建或追加手工单。</span></div><div class="selection-bar"><span>已选 <strong id="line-count">${ui.lines.size}</strong> 项 <span class="muted">／ 同款不同明细不合并</span></span><div class="actions">${button('清空', 'clear-lines', 'text')}${button('批量安排制作', 'arrange', 'primary')}</div></div>
    ${table([check('all-lines', '', available.every(l => ui.lines.has(l.id)), '全选可安排的订单明细'), '商品 / 客户货号', '订购', '已安排', '未安排', '旧记录核对'], state.lines.map(l => `<tr class="${ui.lines.has(l.id) ? 'selected' : ''}"><td>${check('line', l.id, ui.lines.has(l.id), `选择明细 ${l.id} ${l.code}`, D.remaining(state, l) === 0)}</td><td>${product(l)}</td><td>${l.qty} ${l.unit}</td><td>${D.planned(state, l.id)}</td><td><strong class="${D.remaining(state, l) ? 'number' : 'muted'}">${D.remaining(state, l)}</strong></td><td>${l.legacy ? button('1 条旧参考 · 查看', 'history', 'text') : '<span class="muted">—</span>'}</td></tr>`))}
    <p class="tip">未安排 = 订购 − 已有生产份额，仅用于计划核对，不是库存缺口。新安排不发料、不预留、不入库、不记出货。</p>`
  const materials = `<div class="card-body"><div class="alert">BOM 为理论用量，正式材料核对与发料仍在对应手工单处理。此 Demo 不演示材料写入。</div>${table(['配件', '理论用量', '来源'], ['<tr><td>耳钩组件</td><td>1,600 个</td><td>珍珠花瓣耳环 · 两条订单明细独立计算</td></tr>', '<tr><td>项链扣</td><td>400 个</td><td>蝴蝶结项链</td></tr>'])}</div>`
  const history = `<div class="card-body"><div class="alert warning">L1 有旧参考批次 500 对，当前订购 600 对；无绑定产出，不自动计为本单生产份额，也不阻止新安排。请先核对历史加工及现有库存。</div><ul class="history-list">${state.events.map(e => `<li>${esc(e)}${sub('仅本次浏览器演示会话')}</li>`).join('')}<li>旧参考批次 DEMO-B15 · 珍珠花瓣耳环 · 500 对${sub('历史参考，不是已出货、实收或现货数量')}</li></ul></div>`
  return `<div class="alert intro">批量处理生产计划，不改变库存、预留或客户出货。<p>先勾选订单商品安排制作，或勾选多张手工单的多个产出，集中核对后统一保存。</p></div>
    <div class="toolbar"><strong>生产工作区</strong><span class="muted">每个模块可独立收起，勾选与筛选保留</span><div class="actions">${button('全部展开', 'expand-all', 'text')}${button('全部收起', 'collapse-all', 'text')}</div></div>
    ${section('demand', '本单生产需求', '6 项', demand, '', tag('1 项旧参考待核对', 'amber'))}
    ${section('handcraft', '手工生产安排', `${state.orders.length} 张 / ${state.outputs.length} 个产出`, sourcesBody(), button('统一分配已选产出', 'allocate', 'primary'))}
    ${section('plating', '电镀生产安排', '0 项', '<div class="empty">暂无电镀安排。本 Demo 重点预览手工批量安排与分配。</div>')}
    ${section('materials', '配件备料与 BOM', '理论用量', materials)}
    ${section('history', '历史与核对记录', `${state.events.length + 1} 条`, history, '', tag('旧参考数量有差异', 'amber'))}`
}
function visibleOutputs() {
  return state.outputs.filter(output => {
    const parent = state.orders.find(o => o.id === output.order), l = D.eligible(state, output)[0]
    return (!ui.supplier || parent.supplier === ui.supplier) && `${output.order} ${l?.name} ${l?.code} ${output.id}`.toLowerCase().includes(ui.keyword.toLowerCase())
  })
}
function sourcesBody() {
  const outputs = visibleOutputs(), enabled = outputs.filter(o => D.selectable(state, o))
  return `<div class="section-tools"><label>商家 <select id="supplier-filter" aria-label="筛选手工商家"><option value="">全部商家</option>${[...new Set(state.orders.map(o => o.supplier))].map(s => `<option ${ui.supplier === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label><input id="source-search" aria-label="搜索手工单或商品" placeholder="搜索手工单 / 商品 / 产出" value="${esc(ui.keyword)}"><span class="muted">勾选跨手工单保留，筛选不清空选择</span></div>
    <div class="selection-bar"><label class="check-label">${check('all-outputs', '', enabled.length > 0 && enabled.every(o => ui.outputs.has(o.id)), '全选当前筛选中的可编辑产出', enabled.length === 0)}全选当前可编辑产出</label><div class="actions"><span>已选 <strong id="output-count">${ui.outputs.size}</strong> 个产出 / <strong id="order-count">${new Set(state.outputs.filter(o => ui.outputs.has(o.id)).map(o => o.order)).size}</strong> 张手工单</span>${button('清空', 'clear-outputs', 'text')}</div></div>
    ${state.orders.map(parent => {
      const children = outputs.filter(o => o.order === parent.id)
      if (!children.length) return ''
      const editable = children.filter(o => D.selectable(state, o))
      return `<div class="source-group"><div class="group-heading">${check('group', parent.id, editable.length > 0 && editable.every(o => ui.outputs.has(o.id)), `选择 ${parent.id} 下的可编辑产出`, !editable.length)}<strong>${parent.id}</strong><span class="muted">${esc(parent.supplier)}</span>${tag(parent.editable ? '制作中' : '已归档 · 只读', parent.editable ? 'green' : '')}</div>${table(['选择', '产出 / 商品', '整条计划', '其他客户', '本单已有', '尚可新增'], children.map(o => {
        const line = D.eligible(state, o)[0]
        return `<tr class="${ui.outputs.has(o.id) ? 'selected' : ''}"><td>${check('output', o.id, ui.outputs.has(o.id), `选择 ${parent.id} 产出 ${o.id}`, !D.selectable(state, o))}</td><td><strong>${esc(line?.name)}</strong>${sub(`产出 ${o.id} · ${o.unit}`)}</td><td>${o.plan}</td><td>${o.other}</td><td><strong class="number">${D.own(o)}</strong></td><td>${D.capacity(o) - D.own(o)}${sub('公共计划量，非现货')}</td></tr>`
      }))}</div>`
    }).join('') || '<div class="empty">没有匹配的手工单；其他筛选下的勾选仍保留。</div>'}<p class="tip">已归档产出只读。每个产出可分给同款的不同订单明细，但不能超过整条计划和各明细订购数量。</p>`
}
function syncSelections() {
  for (const input of app.querySelectorAll('[data-check="line"]')) input.checked = ui.lines.has(input.dataset.id)
  for (const input of app.querySelectorAll('[data-check="output"]')) input.checked = ui.outputs.has(input.dataset.id)
  const allLines = state.lines.filter(l => D.remaining(state, l) > 0)
  const allSources = visibleOutputs().filter(o => D.selectable(state, o))
  const sync = (element, items, selected) => {
    if (!element) return
    const count = items.filter(i => selected.has(i.id)).length
    element.checked = items.length > 0 && count === items.length
    element.indeterminate = count > 0 && count < items.length
  }
  sync(app.querySelector('[data-check="all-lines"]'), allLines, ui.lines)
  sync(app.querySelector('[data-check="all-outputs"]'), allSources, ui.outputs)
  for (const el of app.querySelectorAll('[data-check="group"]')) sync(el, allSources.filter(o => o.order === el.dataset.id), ui.outputs)
  for (const el of app.querySelectorAll('[data-check="line"], [data-check="output"]')) el.closest('tr').classList.toggle('selected', el.checked)
  const update = (id, text) => { const el = app.querySelector(`#${id}`); if (el) el.textContent = text }
  update('line-count', ui.lines.size); update('output-count', ui.outputs.size)
  update('order-count', new Set(state.outputs.filter(o => ui.outputs.has(o.id)).map(o => o.order)).size)
  for (const b of app.querySelectorAll('[data-action="arrange"]')) b.disabled = !ui.lines.size
  for (const b of app.querySelectorAll('[data-action="allocate"]')) b.disabled = !ui.outputs.size
}
function toast(message) {
  const el = document.querySelector('#toast')
  clearTimeout(timer); el.textContent = message; el.classList.add('visible')
  timer = setTimeout(() => el.classList.remove('visible'), 4000)
}
function showDialog(type) {
  returnFocus = document.activeElement
  if (type === 'arrange') draft = { type, supplier: '青禾手作', target: '', reviewed: false, rows: state.lines.filter(l => ui.lines.has(l.id)).map(l => ({ lineId: l.id, plan: D.remaining(state, l), share: D.remaining(state, l) })) }
  else draft = { type, rows: state.outputs.filter(o => ui.outputs.has(o.id)).map(o => ({ outputId: o.id, allocations: Object.fromEntries(D.eligible(state, o).map(l => [l.id, o.allocations[l.id] || 0])) })) }
  renderDialog(); modal.showModal()
}
function renderDialog() {
  const arrange = draft.type === 'arrange'
  modal.innerHTML = `<form id="batch-form" novalidate><div class="dialog-head"><h2 id="dialog-title">${arrange ? '批量安排手工制作' : '统一核对本单分配'}</h2>${button('×', 'close', '', 'aria-label="关闭并取消"')}</div><div class="dialog-body"><div class="alert">${arrange ? '同一商家，多款商品放入同一张手工单。每条订单明细新建独立产出，不自动合并。' : '跨多张手工单、多个产出一次保存。输入的是“分配后本单份额”，不是在已有份额上再次增加。'}</div>
    ${arrange ? arrangeForm() : allocationForm()}
    <div class="alert error modal-error" id="modal-error" role="alert"></div></div><div class="dialog-footer"><span class="draft-total">${arrange ? `已选 ${draft.rows.length} 条明细 · 材料另在手工单核对` : `${draft.rows.length} 个产出 · 未选产出与其他客户份额不变`}</span>${button('取消', 'close')}<button class="primary" type="submit">${arrange ? '确认整批安排' : '确认统一分配'}</button></div></form>`
}
function targets() {
  return `<option value="">新建一张手工单</option>${state.orders.filter(o => o.editable && o.supplier === draft.supplier).map(o => `<option value="${o.id}" ${draft.target === o.id ? 'selected' : ''}>追加到 ${o.id}</option>`).join('')}`
}
function arrangeForm() {
  return `<div class="form-grid"><label class="field">手工商家<select id="draft-supplier">${['青禾手作', '拾光工坊'].map(s => `<option ${draft.supplier === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label><label class="field">目标手工单<select id="draft-target">${targets()}</select></label></div>
    ${table(['订单商品', '未安排', '整条制作数量', '其中本单份额'], draft.rows.map((r, i) => {
      const l = state.lines.find(l => l.id === r.lineId)
      return `<tr><td>${product(l)}</td><td>${D.remaining(state, l)} ${l.unit}</td><td><input class="qty" type="number" min="1" step="1" data-row="${i}" data-key="plan" value="${r.plan}" aria-label="${l.id} 整条制作数量"></td><td><input class="qty" type="number" min="1" step="1" data-row="${i}" data-key="share" value="${r.share}" aria-label="${l.id} 本单份额"></td></tr>`
    }))}<p class="section-note">默认值仅参考“未安排量”，不是尚待备货量。整条制作数量可以大于本单份额，多出的部分保持公共计划，不变成库存。</p>
    ${draft.rows.some(r => state.lines.find(l => l.id === r.lineId).legacy) ? '<div class="alert warning"><strong>有旧批次参考，需先人工核对</strong><p>旧批次未自动计入生产份额。新安排为 0 不代表从未生产，请只填写实际仍需制作的数量。</p><label class="check-label"><input type="checkbox" id="draft-reviewed">我已核对历史加工及现有库存</label></div>' : ''}`
}
function allocationForm() {
  return `${table(['来源 / 可供本单总量', '订单明细', '本单已有', '分配后数量'], draft.rows.flatMap((r, i) => {
    const o = state.outputs.find(o => o.id === r.outputId)
    return D.eligible(state, o).map(l => `<tr><td><strong>${o.order} / ${o.id}</strong>${sub(`${state.orders.find(p => p.id === o.order).supplier} · 可供本单 ${D.capacity(o)} ${o.unit}`)}${sub(`整条计划 ${o.plan} − 其他客户 ${o.other}`)}</td><td>${product(l)}</td><td>${o.allocations[l.id] || 0}</td><td><input class="qty" type="number" min="0" step="1" data-row="${i}" data-line="${l.id}" value="${r.allocations[l.id]}" aria-label="${o.id} 分配给 ${l.id}"></td></tr>`)
  }))}<div class="alert warning">同款重复行（如 L1 与 L4）按客户货号分别填写。填 0 可取消所选产出对该明细的份额；其他未选产出不会被清空。</div><h3>分配后整单核对</h3><div id="allocation-summary">${allocationSummary()}</div>`
}
function allocationSummary() {
  const replacements = new Map(draft.rows.map(r => [r.outputId, r.allocations]))
  const sources = table(['所选产出', '可供本单上限', '分配后本单合计'], draft.rows.map(r => {
    const o = state.outputs.find(o => o.id === r.outputId)
    const valid = Object.values(r.allocations).every(v => String(v).trim() !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0)
    const total = Object.values(r.allocations).reduce((n, v) => n + Number(v), 0)
    return `<tr><td>${o.order} / ${o.id}</td><td>${D.capacity(o)} ${o.unit}</td><td class="${total > D.capacity(o) ? 'amber' : 'green'}">${valid ? total : '待填写'}${total > D.capacity(o) ? ' · 超出上限' : ''}</td></tr>`
  }))
  return sources + table(['订单明细', '订购上限', '分配后合计（含未选产出）'], state.lines.filter(l => draft.rows.some(r => l.id in r.allocations)).map(l => {
    const n = state.outputs.reduce((sum, o) => sum + Number((replacements.get(o.id) || o.allocations)[l.id] || 0), 0)
    const valid = draft.rows.every(r => !(l.id in r.allocations) || (String(r.allocations[l.id]).trim() !== '' && Number.isSafeInteger(Number(r.allocations[l.id])) && Number(r.allocations[l.id]) >= 0))
    return `<tr><td>${l.code} · ${l.id}</td><td>${l.qty}</td><td class="${n > l.qty ? 'amber' : 'green'}">${valid && Number.isFinite(n) ? n : '待填写'} ${l.unit}${n > l.qty ? ' · 超出上限' : ''}</td></tr>`
  }))
}
function closeDialog() { modal.close(); draft = null; returnFocus?.focus() }
function setOpen(id, open) {
  if (open) ui.closed.delete(id); else ui.closed.add(id)
  const toggle = app.querySelector(`[data-action="collapse"][data-id="${id}"]`)
  if (!toggle) return
  toggle.setAttribute('aria-expanded', String(open)); toggle.closest('header').classList.toggle('closed', !open)
  app.querySelector(`#body-${id}`).hidden = !open
}
document.addEventListener('click', event => {
  const el = event.target.closest('[data-action]')
  if (!el) return
  const { action, id } = el.dataset
  if (action === 'close') return closeDialog()
  if (action === 'tab') { ui.tab = id; location.hash = id; render() }
  if (action === 'filter') { ui.filter = id; render() }
  if (action === 'historical') { state.historical = !state.historical; render() }
  if (action === 'reset') { state = D.createState(); ui.lines.clear(); ui.outputs.clear(); ui.closed.clear(); ui.filter = 'all'; ui.keyword = ''; ui.supplier = ''; render(); toast('演示数据已重置，未操作真实业务数据。') }
  if (action === 'collapse') setOpen(id, ui.closed.has(id))
  if (action === 'expand-all' || action === 'collapse-all') for (const id of ['demand', 'handcraft', 'plating', 'materials', 'history']) setOpen(id, action === 'expand-all')
  if (action === 'clear-lines') { ui.lines.clear(); syncSelections() }
  if (action === 'clear-outputs') { ui.outputs.clear(); syncSelections() }
  if (action === 'arrange' && ui.lines.size) showDialog('arrange')
  if (action === 'allocate' && ui.outputs.size) showDialog('allocate')
  if (action === 'history') { setOpen('history', true); const target = app.querySelector('#section-history'); target.scrollIntoView({ behavior: 'smooth', block: 'start' }); target.focus({ preventScroll: true }) }
})
document.addEventListener('change', event => {
  const el = event.target, kind = el.dataset.check
  if (kind) {
    const toggle = (set, id) => el.checked ? set.add(id) : set.delete(id)
    if (kind === 'line') toggle(ui.lines, el.dataset.id)
    if (kind === 'output') toggle(ui.outputs, el.dataset.id)
    if (kind === 'all-lines') for (const l of state.lines.filter(l => D.remaining(state, l) > 0)) toggle(ui.lines, l.id)
    if (kind === 'all-outputs' || kind === 'group') for (const o of visibleOutputs().filter(o => D.selectable(state, o) && (kind !== 'group' || o.order === el.dataset.id))) toggle(ui.outputs, o.id)
    syncSelections()
  }
  if (el.id === 'supplier-filter') { ui.supplier = el.value; render() }
  if (el.id === 'draft-supplier') { draft.supplier = el.value; draft.target = ''; modal.querySelector('#draft-target').innerHTML = targets() }
  if (el.id === 'draft-target') draft.target = el.value
  if (el.id === 'draft-reviewed') draft.reviewed = el.checked
})
document.addEventListener('input', event => {
  const el = event.target
  if (el.id === 'source-search') {
    ui.keyword = el.value
    const start = el.selectionStart, end = el.selectionEnd
    render(); const input = app.querySelector('#source-search'); input.focus(); input.setSelectionRange(start, end)
  }
  if (el.dataset.row !== undefined && draft) {
    const row = draft.rows[Number(el.dataset.row)]
    if (el.dataset.key) row[el.dataset.key] = el.value
    if (el.dataset.line) { row.allocations[el.dataset.line] = el.value; modal.querySelector('#allocation-summary').innerHTML = allocationSummary() }
  }
})
modal.addEventListener('submit', event => {
  event.preventDefault()
  if (!draft) return
  try {
    let message
    if (draft.type === 'arrange') { const id = D.arrange(state, draft); ui.lines.clear(); message = `已在 ${id} 保存整批制作计划（仅 Demo）。` }
    else { D.allocate(state, draft.rows); ui.outputs.clear(); message = '已统一保存全部所选产出，其他客户份额不变（仅 Demo）。' }
    modal.close(); draft = null; render(); toast(message)
    app.querySelector('[data-action="arrange"]')?.focus()
  } catch (error) {
    const el = modal.querySelector('#modal-error'); el.textContent = `${error.message} 整批未保存。`; el.scrollIntoView({ block: 'nearest' })
  }
})
modal.addEventListener('cancel', event => { event.preventDefault(); closeDialog() })
window.addEventListener('hashchange', () => { ui.tab = location.hash === '#production' ? 'production' : 'details'; render() })
render()
