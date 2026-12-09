import { outputs, materials, scoped, balance, visibleOutputs, totals, validateLine } from './domain.js'

const $ = id => document.getElementById(id)
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const money = value => new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
const number = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value)
const state = { supplier: '', code: '', search: '', date: '', filter: 'all', selected: {}, returns: {}, payment: '未付款' }
let weightOpen = new Set()
let draftReturns = {}
let pendingSwitch = null
let toastTimer

function toast(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 3500)
}

function art(kind) {
  let drawing = ''
  if (kind === 'pearl') {
    drawing = '<path d="M18 15C14 55 50 62 47 15" fill="none" stroke="#b49653" stroke-width="1.5"/>'
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * i / 11
      drawing += `<circle cx="${32 - 14 * Math.cos(a)}" cy="${19 + 26 * Math.sin(a)}" r="3.8" fill="#fefdf5" stroke="#d1c5ab" stroke-width=".65"/><circle cx="${31 - 14 * Math.cos(a)}" cy="${18 + 26 * Math.sin(a)}" r="1.2" fill="#fff"/>`
    }
    drawing += '<path d="M30 46l2-3 3 3-3 5z" fill="#c4a25e"/>'
  } else if (kind === 'heart') {
    drawing = '<path d="M12 23C5 13 19 9 23 18C27 9 41 13 34 23L23 35Z" fill="#c5a262" stroke="#b39254"/><path d="M31 40C25 31 38 27 42 35C46 27 59 31 52 40L42 51Z" fill="#cbb176" stroke="#b39254"/><path d="M16 20l5 9m-1-12 6 12m10 7 5 9m0-11 5 8" stroke="#dfc692" stroke-width="1"/>'
  } else if (kind === 'chain') {
    drawing = '<path d="M11 43L53 20" stroke="#b99752" stroke-width="1.5"/><ellipse cx="14" cy="42" rx="6" ry="3" fill="none" stroke="#bd9a57" transform="rotate(-30 14 42)"/><ellipse cx="50" cy="21" rx="6" ry="3" fill="none" stroke="#bd9a57" transform="rotate(-30 50 21)"/>'
    for (const [x, y] of [[23, 37], [33, 31], [43, 25]]) drawing += `<circle cx="${x}" cy="${y}" r="6" fill="#fcf9e9" stroke="#d7c8a6"/><circle cx="${x - 2}" cy="${y - 2}" r="2" fill="#fffef9"/>`
  } else {
    drawing = '<path d="M32 16C27 26 18 31 18 40C18 57 46 57 46 40C46 31 37 26 32 16Z" fill="#b9884a" stroke="#c5a167" stroke-width="3"/><path d="M32 22L24 39 32 48 40 39Z" fill="#d4a567"/><path d="M32 22v26l8-9Z" fill="#a87639"/><ellipse cx="32" cy="13" rx="3" ry="5" fill="none" stroke="#b89c60" stroke-width="2"/>'
  }
  return `<div class="product-art" aria-hidden="true"><svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" fill="${kind === 'heart' ? '#f5efe4' : '#f6f3eb'}"/>${drawing}</svg></div>`
}

function newLine(row) { return { qty: String(balance(row) || 1), price: '', weight: '', weightUnit: 'g' } }

function renderRows() {
  const rows = visibleOutputs(state)
  const available = scoped(outputs, state.supplier, state.code)
  $('output-count').textContent = `${available.length} 条来源`
  $('selected-count').textContent = Object.keys(state.selected).length
  $('select-visible').disabled = rows.length === 0
  $('select-visible').textContent = rows.length && rows.every(r => state.selected[r.id]) ? '取消当前结果' : '选择当前结果'
  document.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter)))
  if (!rows.length) {
    $('output-list').innerHTML = `<div class="empty-state"><span>◇</span><strong>${!state.supplier ? '这次收回哪位商家的货？' : '没有符合条件的来源'}</strong><p>${!state.supplier ? '先选择手工商家，或输入回执编码定位。<br>试试演示编码 AF028。' : '更换搜索条件试试；已选内容仍保留在本次回收中。'}</p>${state.supplier ? '<button class="button" id="clear-filters">清除列表筛选</button>' : ''}</div>`
  } else $('output-list').innerHTML = rows.map(row => {
    const line = state.selected[row.id]
    const remaining = balance(row)
    return `<article class="output-row ${line ? 'selected' : ''}" data-row="${row.id}">
      <div class="product-line"><input class="row-check" type="checkbox" data-select="${row.id}" aria-label="选择 ${esc(row.name)} 来源 ${row.order}" ${line ? 'checked' : ''}>${art(row.art)}<div class="product-copy"><div class="product-title">${esc(row.name)} <span class="kind-tag">${row.kind}</span></div><div class="product-spec">${row.spec}</div><div class="source-line"><span>${row.sku}</span><span>·</span><button class="order-link" data-peek="${row.id}" aria-label="查看来源 ${row.order}">${row.order.replace('HC-DEMO-', '演示 HC-')} ↗</button><span>${row.date.slice(5).replace('-', '/')}</span></div></div><div class="balance ${remaining === 0 ? 'settled' : ''}"><span>${remaining === 0 ? '原来源' : '尚未收回'}</span><strong>${remaining === 0 ? '已结清' : `${number(remaining)}<small>${row.unit}</small>`}</strong></div></div>
      ${line ? `<div class="entry-line"><label class="entry-field"><span>本次回收 <em>*</em></span><div class="input-unit"><input type="number" min="1" step="1" inputmode="numeric" data-id="${row.id}" data-input="qty" aria-label="${row.order} ${row.name} 本次回收" value="${esc(line.qty)}"><span>${row.unit}</span></div></label><label class="entry-field"><span>手工单价</span><div class="input-unit"><input type="number" min="0" step="0.0000001" inputmode="decimal" data-id="${row.id}" data-input="price" aria-label="${row.order} ${row.name} 手工单价" placeholder="选填" value="${esc(line.price)}"><span>元/${row.unit}</span></div></label><div class="line-amount"><small>本行金额</small><span data-amount="${row.id}"></span></div></div><div class="extra-line"><span class="after-note" data-after="${row.id}"></span><button class="weight-toggle" data-weight="${row.id}" aria-expanded="${weightOpen.has(row.id)}">${weightOpen.has(row.id) ? '－ 收起重量' : '＋ 记录重量（选填）'}</button></div><div class="weight-fields" ${weightOpen.has(row.id) ? '' : 'hidden'}><label for="weight-${row.id}">本次重量</label><input id="weight-${row.id}" type="number" min="0" step="any" inputmode="decimal" placeholder="选填" data-id="${row.id}" data-input="weight" value="${esc(line.weight)}"><select aria-label="${row.name} 重量单位" data-id="${row.id}" data-input="weightUnit"><option ${line.weightUnit === 'g' ? 'selected' : ''}>g</option><option ${line.weightUnit === 'kg' ? 'selected' : ''}>kg</option></select><span>不参与手工费计算</span></div><div class="row-error" id="error-${row.id}" role="alert" hidden></div>` : ''}
    </article>`
  }).join('')
  const hidden = Object.keys(state.selected).filter(id => !rows.some(r => r.id === id)).length
  $('list-caption').textContent = hidden ? `显示 ${rows.length} 条 · 另有 ${hidden} 条已选来源被筛选隐藏` : `显示 ${rows.length} / ${available.length} 条来源 · 已选 ${Object.keys(state.selected).length} 条`
  renderSummary()
}

function renderSummary() {
  const total = totals(state)
  const returnRows = scoped(materials, state.supplier, state.code).filter(r => state.returns[r.id])
  $('summary-merchant').innerHTML = `<span>${esc(state.supplier.charAt(0) || '◇')}</span>${esc(state.supplier || '尚未选择商家')}`
  $('summary-items').innerHTML = `<div class="summary-label"><span>产出回收</span><span>${total.rows.length} 条来源</span></div>${total.rows.map(r => {
    const line = state.selected[r.id]
    const invalid = !!validateLine(line)
    return `<div class="summary-item"><span>${r.name}</span><small>${number(Number(line.qty) || 0)} ${r.unit} · ${r.order.replace('HC-DEMO-', 'HC-')}</small><b>${invalid ? '待核对' : line.price === '' ? '待定价' : `¥ ${money(Number(line.qty) * Number(line.price))}`}</b></div>`
  }).join('') || '<div class="summary-item"><small>尚未选择回收产出</small></div>'}${returnRows.length ? `<div class="summary-materials"><span>配件退料</span><span>${returnRows.length} 项 · 不计费</span></div>` : ''}`
  $('total-amount').textContent = `¥ ${money(total.amount)}`
  $('mobile-total').textContent = `¥ ${money(total.amount)}`
  $('mobile-count').textContent = `已选 ${total.rows.length} 条产出${returnRows.length ? ` / ${returnRows.length} 项退料` : ''}`
  $('price-note').textContent = total.unpriced ? `${total.unpriced} 条产出未填单价，当前为已定价部分金额。` : '数量 × 手工单价，按本次实际回收计算。'
  $('summary-warning').hidden = total.over === 0
  $('summary-warning').textContent = `${total.over} 条来源本次实收超过尚未收回数量，可按实际数量提交，请确认已核实。`
  document.querySelectorAll('[data-payment]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.payment === state.payment)))
  $('materials-caption').textContent = returnRows.length ? `本次退回 ${returnRows.length} 项配件，按各自单位记录，不计手工费。` : '未用完的材料单独退回，不计入产出及手工费。'
  $('edit-materials').textContent = returnRows.length ? `编辑退料 · ${returnRows.length}` : '＋ 添加退料'
  $('materials-chips').innerHTML = returnRows.map(r => `<span class="material-chip">${r.name} × ${number(state.returns[r.id])} ${r.unit}</span>`).join('')
  for (const row of total.rows) {
    const line = state.selected[row.id]; const remaining = balance(row); const qty = Number(line.qty) || 0
    const amount = document.querySelector(`[data-amount="${row.id}"]`)
    if (!amount) continue
    const error = validateLine(line)
    amount.textContent = error ? '待核对' : line.price === '' ? '—' : `¥ ${money(qty * Number(line.price))}`
    const after = document.querySelector(`[data-after="${row.id}"]`)
    after.classList.toggle('over', qty > remaining)
    after.textContent = error ? '请核对录入内容' : qty > remaining ? `超出未收 ${number(qty - remaining)} ${row.unit} · 允许实际超收` : `本次后尚未收回 ${number(Math.max(remaining - qty, 0))} ${row.unit}`
    $(`error-${row.id}`).hidden = !error
    $(`error-${row.id}`).textContent = error
  }
}

function renderScope() {
  $('supplier').value = state.supplier
  $('supplier').disabled = !!state.code
  $('code').value = state.code
  $('supplier-hint').textContent = state.code ? '已按回执定位，清除后可更换' : '选择本次交回货物的商家'
  $('scope-banner').hidden = !state.code
  $('scope-banner').innerHTML = state.code ? `<span>⌗ 已定位回执 <strong>${esc(state.code)}</strong> · 仅显示该手工单来源</span><button id="clear-code">清除定位 ×</button>` : ''
  $('code-error').hidden = true
  $('search').value = state.search
  $('source-date').value = state.date
}

function switchSource(supplier, code = '') {
  const apply = () => {
    Object.assign(state, { supplier, code, selected: {}, returns: {}, search: '', date: '', filter: 'all' })
    weightOpen.clear(); renderScope(); renderRows()
  }
  if (supplier === state.supplier && code === state.code) { renderScope(); return }
  if (Object.keys(state.selected).length || Object.keys(state.returns).length) {
    pendingSwitch = apply
    $('supplier').value = state.supplier
    $('switch-dialog').showModal()
  } else apply()
}

function locateCode() {
  const code = $('code').value.trim().toUpperCase()
  const row = outputs.find(r => r.code === code)
  if (!row || code.length !== 5) {
    $('code-error').textContent = '未找到演示回执，请试试 AF028、AF031 或 XL033。'
    $('code-error').hidden = false
    return
  }
  switchSource(row.supplier, code)
}

function scene(name) {
  Object.assign(state, { supplier: name === 'empty' ? '' : '阿芳手工坊', code: name === 'code' ? 'AF028' : '', search: '', date: '', filter: 'all', selected: {}, returns: {}, payment: '未付款' })
  if (name !== 'empty') state.selected = {
    o1: { qty: '120', price: '1.8', weight: '', weightUnit: 'g' },
    o2: { qty: '80', price: '0.65', weight: '', weightUnit: 'g' },
  }
  if (name === 'over') {
    state.selected = { o1: { qty: '135', price: '1.8', weight: '', weightUnit: 'g' }, o5: { qty: '8', price: '0.8', weight: '', weightUnit: 'g' } }
  }
  weightOpen = new Set()
  $('receipt-date').value = '2026-11-24'; $('note').value = ''
  document.querySelectorAll('[data-scene]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scene === name)))
  renderScope(); renderRows()
}

function openMaterials() {
  if (!state.supplier) { toast('请先选择手工商家或定位回执'); $('supplier').focus(); return }
  draftReturns = { ...state.returns }
  $('material-error').hidden = true
  const rows = scoped(materials, state.supplier, state.code)
  $('material-rows').innerHTML = rows.map(r => `<div class="material-row"><input type="checkbox" class="row-check" data-material="${r.id}" aria-label="退回 ${r.name} 来源 ${r.order}" ${draftReturns[r.id] ? 'checked' : ''}><div>${r.name}<small>${r.sku} · ${r.order.replace('HC-DEMO-', 'HC-')}<br>${r.balance > 0 ? `未退 ${number(r.balance)} ${r.unit}` : '已结清 · 可按实际数量继续退料'}</small></div><label>本次退料<div class="input-unit"><input type="number" min="0.0001" step="0.0001" inputmode="decimal" data-material-qty="${r.id}" aria-label="${r.name} 退料数量" value="${esc(draftReturns[r.id] ?? '')}" ${draftReturns[r.id] ? '' : 'disabled'}><span>${r.unit}</span></div></label></div>`).join('') || '<div class="empty-state">当前来源没有可退回配件</div>'
  updateMaterialCount(); $('materials-dialog').showModal()
}

function updateMaterialCount() { $('material-count').textContent = `已选 ${Object.keys(draftReturns).length} 项配件` }

function peek(id) {
  const row = outputs.find(r => r.id === id)
  $('peek-dialog').innerHTML = `<header><div><div class="eyebrow">SOURCE TRACE</div><h2 id="peek-title">来源手工单</h2><p>${row.order} · ${row.supplier}</p></div><button class="close-button" data-close="peek-dialog" aria-label="关闭来源">×</button></header><div class="dialog-body"><div class="product-line">${art(row.art)}<div><h3>${row.name}</h3><p class="product-spec">${row.sku} · ${row.spec}</p></div></div><div class="peek-grid"><div>预期产出<strong>${number(row.sent)} ${row.unit}</strong></div><div>累计实收<strong>${number(row.received)} ${row.unit}</strong></div><div>已确认损耗<strong>${number(row.loss)} ${row.unit}</strong></div><div>尚未收回<strong>${number(balance(row))} ${row.unit}</strong></div></div><div class="review-info">回执编码：${row.code}<br>单据日期：${row.date}（不等于准确的实际发出时间）<br>此处仅展示虚构来源，不跳转真实业务页面。</div></div><footer><span>同一商品的不同来源独立计算</span><button class="button" data-close="peek-dialog">返回录入</button></footer>`
  $('peek-dialog').showModal()
}

function review() {
  if (!state.supplier) { toast('请先选择手工商家'); $('supplier').focus(); return }
  const total = totals(state)
  const returnRows = scoped(materials, state.supplier, state.code).filter(r => state.returns[r.id])
  if (!total.rows.length && !returnRows.length) { toast('请至少选择一条产出来源或一项配件退料'); return }
  for (const r of total.rows) {
    const error = validateLine(state.selected[r.id])
    if (error) { state.filter = 'selected'; state.search = ''; state.date = ''; renderScope(); renderRows(); document.querySelector(`[data-row="${r.id}"]`).scrollIntoView({ block: 'center', behavior: 'smooth' }); toast(`${r.name}：${error}`); return }
  }
  if (!$('receipt-date').validity.valid) { toast('请填写有效的回收日期'); $('receipt-date').focus(); return }
  $('review-dialog').innerHTML = `<header><div><div class="eyebrow">REVIEW BEFORE SUBMIT</div><h2 id="review-title">核对本次回收单</h2><p>本页仅预览，不入库、不记账、不更新成本。</p></div><button class="close-button" data-close="review-dialog" aria-label="关闭单据核对">×</button></header><div class="dialog-body"><div class="review-info">${esc(state.supplier)} · ${esc($('receipt-date').value || '创建时使用当前时间')} · ${state.payment}${state.code ? `<br>定位回执：${esc(state.code)}` : ''}${$('note').value ? `<br>备注：${esc($('note').value)}` : ''}</div>${total.rows.length ? '<h3 class="review-section-title">产出回收 · 各单位独立核对</h3>' : ''}${total.rows.map(r => {
    const l = state.selected[r.id]
    return `<div class="review-row"><div>${r.name}<small>${r.order} · ${number(Number(l.qty))} ${r.unit} × ${l.price === '' ? '单价未填' : `¥ ${esc(l.price)}/${r.unit}`}${l.weight !== '' ? ` · 重量 ${esc(l.weight)} ${l.weightUnit}` : ''}</small>${Number(l.qty) > balance(r) ? `<small>超出未收 ${number(Number(l.qty) - balance(r))} ${r.unit} · 按实际数量回收</small>` : ''}</div><b>${l.price === '' ? '未定价' : `¥ ${money(Number(l.qty) * Number(l.price))}`}</b></div>`
  }).join('')}${returnRows.length ? '<h3 class="review-section-title">配件退料 · 不计手工费</h3>' : ''}${returnRows.map(r => `<div class="review-row"><div>${r.name}<small>${r.order}</small></div><b>${number(state.returns[r.id])} ${r.unit}</b></div>`).join('')}<div class="review-grand"><span>${total.unpriced ? '已定价部分合计' : '手工费合计'}</span><strong>¥ ${money(total.amount)}</strong></div><div class="review-note">${total.unpriced ? `${total.unpriced} 条产出未填单价，不将未定价项目视为免费。<br>` : ''}${total.over ? `${total.over} 条来源存在超收，允许按实际数量回收。<br>` : ''}正式流程仍保留配件不足提醒及手工费成本变动的单独确认。本 Demo 不模拟真实库存、成本或付款写入。</div></div><footer><button class="button" data-close="review-dialog">返回修改</button><button class="button primary" id="finish-demo">完成演示，不提交</button></footer>`
  $('review-dialog').showModal()
}

document.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.close) { $(button.dataset.close).close(); return }
  if (button.dataset.scene) { scene(button.dataset.scene); return }
  if (button.dataset.filter) { state.filter = button.dataset.filter; renderRows(); return }
  if (button.dataset.payment) { state.payment = button.dataset.payment; renderSummary(); return }
  if (button.dataset.peek) { peek(button.dataset.peek); return }
  if (button.dataset.weight) {
    const id = button.dataset.weight
    weightOpen.has(id) ? weightOpen.delete(id) : weightOpen.add(id)
    const fields = button.closest('.output-row').querySelector('.weight-fields')
    fields.hidden = !weightOpen.has(id)
    button.setAttribute('aria-expanded', String(weightOpen.has(id)))
    button.textContent = weightOpen.has(id) ? '－ 收起重量' : '＋ 记录重量（选填）'
    return
  }
  switch (button.id) {
    case 'reset-demo': scene('regular'); toast('已恢复日常回收样例'); break
    case 'locate-code': locateCode(); break
    case 'clear-code': switchSource(state.supplier); break
    case 'confirm-switch': pendingSwitch?.(); pendingSwitch = null; $('switch-dialog').close(); break
    case 'clear-filters': state.search = ''; state.date = ''; state.filter = 'all'; renderScope(); renderRows(); break
    case 'select-visible': {
      const rows = visibleOutputs(state); const all = rows.every(r => state.selected[r.id])
      rows.forEach(r => { if (all) delete state.selected[r.id]; else if (!state.selected[r.id]) state.selected[r.id] = newLine(r) })
      renderRows(); break
    }
    case 'edit-materials': openMaterials(); break
    case 'confirm-materials': {
      for (const qty of Object.values(draftReturns)) {
        const error = validateLine({ qty }, true)
        if (error) { $('material-error').textContent = error; $('material-error').hidden = false; return }
      }
      state.returns = { ...draftReturns }; $('materials-dialog').close(); renderSummary(); break
    }
    case 'review': case 'mobile-review': review(); break
    case 'finish-demo': $('review-dialog').close(); toast('演示已完成；未创建单据，未写入任何业务数据。'); break
  }
})

document.addEventListener('change', event => {
  const input = event.target
  if (input.id === 'supplier') { switchSource(input.value); return }
  if (input.id === 'source-date') { state.date = input.value; renderRows(); return }
  if (input.dataset.select) {
    const id = input.dataset.select
    if (input.checked) state.selected[id] = newLine(outputs.find(r => r.id === id))
    else delete state.selected[id]
    renderRows(); return
  }
  if (input.dataset.material) {
    const row = materials.find(r => r.id === input.dataset.material)
    const qty = document.querySelector(`[data-material-qty="${row.id}"]`)
    qty.disabled = !input.checked
    if (input.checked) { draftReturns[row.id] = String(row.balance || 1); qty.value = draftReturns[row.id] }
    else { delete draftReturns[row.id]; qty.value = '' }
    updateMaterialCount(); return
  }
  if (input.dataset.input === 'weightUnit') { state.selected[input.dataset.id].weightUnit = input.value; renderSummary() }
})

document.addEventListener('input', event => {
  const input = event.target
  if (input.id === 'search') { state.search = input.value; renderRows(); return }
  if (input.id === 'code') $('code-error').hidden = true
  if (input.dataset.input && state.selected[input.dataset.id]) { state.selected[input.dataset.id][input.dataset.input] = input.value; renderSummary() }
  if (input.dataset.materialQty) { draftReturns[input.dataset.materialQty] = input.value; $('material-error').hidden = true }
})
$('code').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); locateCode() } })
$('switch-dialog').addEventListener('close', () => { pendingSwitch = null; renderScope() })
scene('regular')
