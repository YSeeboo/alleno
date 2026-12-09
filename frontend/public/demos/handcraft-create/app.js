import {
  materials, catalog, productFor, materialFor, filterCatalog, positiveInteger,
  positiveQuantity, makeOutput, materialRows, applyOutputDraft, summarize, validateDraft,
} from './model.js'

const $ = selector => document.querySelector(selector)
const $$ = selector => [...document.querySelectorAll(selector)]
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const num = value => value == null || value === '' ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 4 })
const unitText = rows => rows.map(row => `${num(row.qty)} ${row.unit}`).join(' / ') || '—'
const state = { outputs: [], extras: [], supplier: '', mode: 'new', target: '', scene: 'regular' }
let drafts = [], kind = 'all', removing = null, toastTimer

// Inline illustrations are deliberately local; no product or image requests.
function art(product) {
  const pearl = (x, y, r = 4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fffdf4" stroke="#d9cba4" stroke-width=".8"/>`
  const drawings = {
    earring: `<path d="M17 14c0-8 10-8 10-1M37 14c0-8 10-8 10-1M20 15v10m20-10v10"/>${pearl(20,31,7)}${pearl(40,31,7)}`,
    necklace: `<path d="M13 8c-5 37 37 43 34 0M13 8q17 9 34 0"/>${pearl(31,40,5)}`,
    connector: `<path d="M8 30h44M12 30l7-6 7 6-7 6zm23 0 7-6 7 6-7 6z"/>${pearl(19,30,5)}${pearl(42,30,5)}`,
    bracelet: `${Array.from({ length: 12 }, (_, i) => pearl(30 + Math.cos(i * Math.PI / 6) * 17, 30 + Math.sin(i * Math.PI / 6) * 17, 4)).join('')}`,
    flower: `${[0, 60, 120, 180, 240, 300].map(a => `<ellipse cx="30" cy="21" rx="5" ry="10" transform="rotate(${a} 30 30)" fill="#f3e8ca"/>`).join('')}${pearl(30,30,4)}`,
    chain: `<path d="m10 42 40-24"/>${[0, 1, 2, 3, 4].map(i => `<ellipse cx="${12+i*9}" cy="${41-i*5}" rx="7" ry="4" transform="rotate(-30 ${12+i*9} ${41-i*5})"/>`).join('')}`,
    pendant: `<path d="M30 9v12"/><ellipse cx="30" cy="33" rx="11" ry="15" fill="#faf5e6"/>${pearl(30,33,6)}`,
  }
  return `<span class="product-art ${esc(product.color || 'cream')}" aria-hidden="true"><svg viewBox="0 0 60 60" fill="none" stroke="#b9a16a" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${drawings[product.art] || drawings.connector}</svg></span>`
}
const kindTag = product => `<span class="kind-tag ${product.kind === 'part' ? 'part' : ''}">${product.kind === 'part' ? '组合配件' : '饰品'}</span>`
function unitOptions(current) {
  return [...new Set([current, '对', '条', '个', '件', '套'])].map(unit => `<option${unit === current ? ' selected' : ''}>${esc(unit)}</option>`).join('')
}
function toast(message) {
  clearTimeout(toastTimer)
  $('#toast').textContent = message
  $('#toast').hidden = false
  toastTimer = setTimeout(() => { $('#toast').hidden = true }, 3500)
}
function showError(selector, message) {
  $(selector).textContent = message
  $(selector).hidden = !message
}
function updateValidity(input, valid) { input.setAttribute('aria-invalid', String(!valid)) }

function reset(scene = 'regular') {
  state.scene = scene
  state.outputs = scene === 'empty' ? [] : [makeOutput(catalog[0].key, 100), makeOutput(catalog[1].key, 80), makeOutput(catalog[2].key, 60)]
  state.extras = []
  state.supplier = scene === 'empty' ? '' : '阿芳手工坊'
  state.mode = 'new'
  state.target = ''
  if (scene === 'manual') {
    state.outputs[0].overrides['PJ-0101'] = 450
    state.outputs[1].overrides['PJ-0201'] = 40
    state.extras.push({ id: 'PJ-0901', qty: 240, unit: '个', manual: true })
  }
  $('#supplier').value = state.supplier
  $('#date').value = ''
  $('#note').value = ''
  $('input[name=mode][value=new]').checked = true
  $$('[data-scene]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.scene === scene)))
  updateTarget()
  renderOutputs()
  renderMaterials()
  renderSummary()
}
function updateTarget() {
  state.target = ''
  $('#target').innerHTML = `<option value="">${state.supplier ? '选择一张待发出的手工单' : '先选择手工商家'}</option>${state.supplier ? `<option value="HC-DEMO-${state.supplier === '阿芳手工坊' ? '024' : '031'}">HC-DEMO-${state.supplier === '阿芳手工坊' ? '024' : '031'} · ${esc(state.supplier)} · 待发出</option>` : ''}`
  $('#target').disabled = !state.supplier
  $('#append-field').hidden = state.mode !== 'append'
  $('#date').disabled = state.mode === 'append'
}
function renderOutputs() {
  $('#output-count').textContent = `${state.outputs.length} 款`
  $('#outputs').innerHTML = state.outputs.length ? state.outputs.map(output => {
    const product = productFor(output.key)
    return `<article class="output-row" data-output="${esc(output.key)}"><div class="product-line">${art(product)}<div class="product-text"><div class="product-title">${esc(product.name)}</div><div class="product-meta">${product.id}${kindTag(product)}</div></div></div><div class="output-edit"><div class="input-unit"><input type="number" min="1" step="1" value="${esc(output.qty)}" data-output-field="qty" aria-label="${esc(product.name)}预期数量" aria-invalid="${!positiveInteger(output.qty)}"><select data-output-field="unit" aria-label="${esc(product.name)}单位">${unitOptions(output.unit)}</select></div><input class="row-note" data-output-field="note" value="${esc(output.note)}" placeholder="＋ 制作备注" maxlength="100" aria-label="${esc(product.name)}制作备注"></div><button class="icon-button row-remove" data-remove-output="${esc(output.key)}" aria-label="移除${esc(product.name)}">×</button></article>`
  }).join('') : `<div class="empty-state"><span class="empty-symbol">◇</span>还没有选择产出<br>从商品库一次勾选多款，或先补充发出材料。<br><button class="button" data-open-picker>＋ 选择要制作的商品</button></div>`
  $('.output-table-head').hidden = !state.outputs.length
}
function renderMaterials() {
  const closed = new Set($$('.material-group:not([open])').map(el => el.dataset.materialGroup))
  $('#materials').innerHTML = state.outputs.map(output => {
    const product = productFor(output.key), rows = materialRows(output)
    return `<details class="material-group" data-material-group="${esc(output.key)}"${closed.has(output.key) ? '' : ' open'}><summary><b>${esc(product.name)}</b><span class="kind-tag">× ${positiveInteger(output.qty) ? num(output.qty) : '待填写'} ${esc(output.unit)}</span><small>${rows.length} 项材料</small></summary>${rows.length ? `<div class="material-table-head"><span>发出配件</span><span>理论用量</span><span>建议数量</span><span>实际发出</span></div>${rows.map(row => `<div class="material-row" data-material="${row.id}"><div class="material-name">${esc(row.name)}<small>${row.id}</small></div><span class="theory">${num(row.theoretical)} ${row.unit}</span><span class="suggestion">${num(row.suggested)} ${row.unit}</span><div class="actual-cell"><div class="input-unit"><input type="number" min="0.0001" step="0.0001" data-material-qty value="${esc(row.qty)}" aria-label="${esc(product.name)}的${esc(row.name)}实际发出" aria-invalid="${!positiveQuantity(row.qty)}"><span>${row.unit}</span></div><div class="actual-caption${row.manual ? ' manual' : ''}"><span>${row.manual ? '手动调整' : 'BOM 自动'}</span><button class="text-button" data-reset-material${row.manual ? '' : ' hidden'}>恢复</button></div></div></div>`).join('')}` : `<div class="missing-bom">此商品尚未配置 BOM，可先使用「补充材料」填写本单发料。不会改动商品资料。</div>`}</details>`
  }).join('') || `<div class="empty-state">选择产出后自动生成 BOM 材料，也可以直接补充材料。</div>`
  renderExtras()
}
function renderExtras() {
  $('#extras').innerHTML = state.extras.length ? `<div class="extras-header"><strong>补充材料</strong><span class="count">独立发料 · 不改 BOM</span></div>${state.extras.map((row, index) => `<div class="extra-row" data-extra="${index}"><div class="material-name">${esc(materialFor(row.id).name)}<small>${row.id}</small></div><div class="input-unit"><input type="number" min="0.0001" step="0.0001" value="${esc(row.qty)}" data-extra-qty aria-label="补充${esc(materialFor(row.id).name)}数量" aria-invalid="${!positiveQuantity(row.qty)}"><span>${row.unit}</span></div><button class="icon-button" data-remove-extra="${index}" aria-label="移除补充${esc(materialFor(row.id).name)}">×</button></div>`).join('')}` : ''
}
function renderSummary() {
  const summary = summarize(state.outputs, state.extras)
  $('#summary-supplier').textContent = state.supplier || '尚未选择商家'
  $('#summary-mode').textContent = state.mode === 'new' ? '＋ 新建独立单 · 待发出' : `↳ 追加至 ${state.target || '待选择的手工单'}`
  $('#summary-kinds').textContent = `${summary.outputKinds} 款`
  $('#summary-outputs').innerHTML = state.outputs.map(output => `<div class="summary-product"><div>${esc(productFor(output.key).name)}<small>${productFor(output.key).id}</small></div><b>${positiveInteger(output.qty) ? num(output.qty) : '待填写'} <small>${esc(output.unit)}</small></b></div>`).join('') || '<p class="helper">尚未选择产出</p>'
  $('#summary-quantities').innerHTML = summary.outputs.map(row => `<span><b>${num(row.qty)}</b>${esc(row.unit)}</span>`).join('')
  $('#summary-material-kinds').textContent = `${summary.materialKinds} 种 / ${summary.materialLines} 行`
  $('#material-count').textContent = `${summary.materialLines} 行`
  $('#summary-materials').innerHTML = summary.materials.map(row => `<span><strong>${num(row.qty)}</strong>${esc(row.unit)}</span>`).join('') || '尚无发出材料'
  $('#manual-caption').textContent = summary.manualLines ? `${summary.manualLines} 行手动调整 · 不同单位分别汇总` : '同配件分来源列示 · 不同单位分别汇总'
  const warning = state.outputs.some(row => !positiveInteger(row.qty)) ? '产出数量待填写，请输入正整数。' : [...state.outputs.flatMap(materialRows), ...state.extras].some(row => !positiveQuantity(row.qty)) ? '实际发出数量待填写，请检查材料。' : summary.missingBom ? `${summary.missingBom} 款尚无 BOM，请核对是否需要补充材料。` : ''
  $('#summary-warning').textContent = warning
  $('#summary-warning').hidden = !warning
  $('#mobile-caption').textContent = `${summary.outputKinds} 款产出 · ${summary.materialKinds} 种材料`
  $('#mobile-quantity').textContent = unitText(summary.outputs)
}

function filtered() {
  return filterCatalog({ search: $('#catalog-search').value, kind, selectedOnly: $('#selected-only').checked, selectedKeys: drafts.map(row => row.key) })
}
function openPicker() {
  drafts = structuredClone(state.outputs)
  kind = 'all'
  $('#catalog-search').value = ''
  $('#batch-qty').value = ''
  $('#selected-only').checked = false
  $$('[data-kind]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === kind)))
  switchPickerTab('catalog')
  showError('#picker-error', '')
  renderCatalog()
  renderDrafts()
  $('#picker').showModal()
}
function renderCatalog() {
  const rows = filtered()
  $('#catalog-count').textContent = `${rows.length} 款商品`
  $('#catalog').innerHTML = rows.map(product => {
    const checked = drafts.some(row => row.key === product.key), existing = state.outputs.some(row => row.key === product.key)
    return `<label class="catalog-card"><input type="checkbox" data-select-product="${esc(product.key)}" aria-label="选择${esc(product.name)}"${checked ? ' checked' : ''}${existing ? ' disabled' : ''}>${art(product)}<div class="product-text"><div class="product-title">${esc(product.name)}</div><div class="product-meta">${product.id}${kindTag(product)}</div></div><span class="bom-status${product.bom.length ? '' : ' warn'}">${existing ? '主单已有' : product.bom.length ? `${product.bom.length} 项 BOM` : '暂无 BOM'}</span></label>`
  }).join('') || '<div class="empty-state">没有匹配的商品，试试其他名称或筛选条件。</div>'
  const selectable = rows.filter(product => !state.outputs.some(row => row.key === product.key))
  const selected = selectable.filter(product => drafts.some(row => row.key === product.key)).length
  $('#select-filtered').disabled = !selectable.length
  $('#select-filtered').checked = selectable.length > 0 && selected === selectable.length
  $('#select-filtered').indeterminate = selected > 0 && selected < selectable.length
}
function updateDraftCaption() {
  const added = drafts.filter(row => !state.outputs.some(output => output.key === row.key)).length
  $('#draft-count').textContent = `${drafts.length} 款`
  $('#mobile-draft-count').textContent = drafts.length
  $('#picker-caption').textContent = `已选 ${drafts.length} 款 · 新增 ${added} 款`
  $('#confirm-outputs').textContent = state.outputs.length ? '更新制作清单' : '加入制作清单'
}
function renderDrafts() {
  $('#drafts').innerHTML = drafts.map(row => {
    const product = productFor(row.key), existing = state.outputs.some(output => output.key === row.key)
    return `<article class="draft-row" data-draft="${esc(row.key)}"><div class="draft-row-head"><div><strong>${esc(product.name)}</strong><br><small>${product.id} · ${existing ? '主单已有，移除请在主单操作' : '待加入'}</small></div>${existing ? '' : `<button class="icon-button" data-remove-draft="${esc(row.key)}" aria-label="取消选择${esc(product.name)}">×</button>`}</div><div class="input-unit"><input type="number" min="1" step="1" value="${esc(row.qty)}" data-draft-field="qty" aria-label="${esc(product.name)}待选数量" aria-invalid="${!positiveInteger(row.qty)}"><select data-draft-field="unit" aria-label="${esc(product.name)}待选单位">${unitOptions(row.unit)}</select></div><input class="row-note" data-draft-field="note" value="${esc(row.note)}" placeholder="制作备注（选填）" maxlength="100" aria-label="${esc(product.name)}待选备注"></article>`
  }).join('') || '<div class="empty-state"><span class="empty-symbol">＋</span>从左侧商品库勾选产出<br>手机可切换「商品库」添加</div>'
  updateDraftCaption()
}
function toggleProduct(key, selected) {
  if (state.outputs.some(row => row.key === key)) return
  if (selected && !drafts.some(row => row.key === key)) drafts.push(makeOutput(key))
  if (!selected) drafts = drafts.filter(row => row.key !== key)
}
function switchPickerTab(tab) {
  $('#picker').dataset.tab = tab
  $$('[data-picker-tab]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.pickerTab === tab)))
}
function openExtra() {
  $('#extra-part').innerHTML = materials.map(row => `<option value="${row.id}"${row.id === 'PJ-0901' ? ' selected' : ''}>${row.id} · ${row.name}</option>`).join('')
  $('#extra-qty').value = 100
  $('#extra-unit').value = materialFor($('#extra-part').value).unit
  showError('#extra-error', '')
  $('#material-picker').showModal()
}
function review() {
  const error = validateDraft(state.supplier, state.mode, state.target, state.outputs, state.extras)
  if (error) {
    toast(error)
    const invalid = $('[aria-invalid=true]')
    if (!state.supplier) $('#supplier').focus()
    else if (state.mode === 'append' && !state.target) $('#target').focus()
    else if (invalid) invalid.focus()
    return
  }
  const summary = summarize(state.outputs, state.extras)
  const date = state.mode === 'append' ? '沿用原单日期' : $('#date').value || '当前时间'
  const groupedMaterials = state.outputs.map(output => ({ title: productFor(output.key).name, rows: materialRows(output) }))
  if (state.extras.length) groupedMaterials.push({ title: '独立补充材料', rows: state.extras.map(row => ({ ...materialFor(row.id), ...row })) })
  $('#review-dialog').innerHTML = `<header class="dialog-head"><div><div class="eyebrow">REVIEW / DEMO ONLY</div><h2 id="review-title">核对本次制作</h2><p>确认产出与实际发料，正式流程下一步保存为「待发出」。</p></div><button class="icon-button" data-close="review-dialog" aria-label="关闭制作核对">×</button></header><div class="review-body"><div class="review-info">${esc(state.supplier)} · ${state.mode === 'new' ? '新建独立手工单' : `追加 ${esc(state.target)}`}<small>日期：${esc(date)} · 不自动合单 · 不扣减库存</small></div><h3>预期产出 · ${summary.outputKinds} 款</h3>${state.outputs.map(output => `<div class="review-row"><div>${esc(productFor(output.key).name)}<small>${productFor(output.key).id}${output.note ? ` · ${esc(output.note)}` : ''}</small></div><b>${num(output.qty)} ${esc(output.unit)}</b></div>`).join('') || '<p class="helper">本单仅发出材料，未选择预期产出。</p>'}${groupedMaterials.map(group => `<h3>${esc(group.title)} · 发出材料</h3>${group.rows.map(row => `<div class="review-row"><div>${esc(row.name)}<small>${row.id} · ${row.manual ? '手动数量' : 'BOM 自动'}</small></div><b>${num(row.qty)} ${esc(row.unit)}</b></div>`).join('')}`).join('')}<h3>实际发出合计</h3><p>${esc(unitText(summary.materials))}</p>${$('#note').value ? `<h3>本单备注</h3><p class="helper">${esc($('#note').value)}</p>` : ''}<div class="review-note">这是交互设计 Demo。所有数据仅在本页内存中演示，不调用创建、追加、发出或库存接口。</div></div><footer class="dialog-footer"><span>不会写入任何业务数据</span><div><button class="button" data-close="review-dialog">返回修改</button><button class="button primary" id="simulate-create">${state.mode === 'new' ? '模拟创建' : '模拟追加'}</button></div></footer>`
  $('#review-dialog').showModal()
}

// Values enter the model on input, without rebuilding the focused input node.
$('#outputs').addEventListener('input', event => {
  const field = event.target.dataset.outputField
  if (!field) return
  const output = state.outputs.find(row => row.key === event.target.closest('[data-output]').dataset.output)
  output[field] = event.target.value
  if (field === 'qty') { updateValidity(event.target, positiveInteger(output.qty)); renderMaterials() }
  renderSummary()
})
$('#materials').addEventListener('input', event => {
  if (!event.target.hasAttribute('data-material-qty')) return
  const row = event.target.closest('[data-material]')
  const output = state.outputs.find(output => output.key === event.target.closest('[data-material-group]').dataset.materialGroup)
  output.overrides[row.dataset.material] = event.target.value
  updateValidity(event.target, positiveQuantity(event.target.value))
  row.querySelector('.actual-caption').classList.add('manual')
  row.querySelector('.actual-caption span').textContent = '手动调整'
  row.querySelector('[data-reset-material]').hidden = false
  renderSummary()
})
$('#materials').addEventListener('click', event => {
  if (!event.target.closest('[data-reset-material]')) return
  const row = event.target.closest('[data-material]')
  const output = state.outputs.find(output => output.key === event.target.closest('[data-material-group]').dataset.materialGroup)
  delete output.overrides[row.dataset.material]
  renderMaterials()
  renderSummary()
})
$('#extras').addEventListener('input', event => {
  if (!event.target.hasAttribute('data-extra-qty')) return
  state.extras[Number(event.target.closest('[data-extra]').dataset.extra)].qty = event.target.value
  updateValidity(event.target, positiveQuantity(event.target.value))
  renderSummary()
})
$('#drafts').addEventListener('input', event => {
  const field = event.target.dataset.draftField
  if (!field) return
  drafts.find(row => row.key === event.target.closest('[data-draft]').dataset.draft)[field] = event.target.value
  if (field === 'qty') updateValidity(event.target, positiveInteger(event.target.value))
  showError('#picker-error', '')
})
$('#catalog').addEventListener('change', event => {
  if (!event.target.dataset.selectProduct) return
  toggleProduct(event.target.dataset.selectProduct, event.target.checked)
  renderCatalog()
  renderDrafts()
})
$('#catalog-search').addEventListener('input', renderCatalog)
$('#selected-only').addEventListener('change', renderCatalog)
$('#select-filtered').addEventListener('change', event => {
  filtered().forEach(row => toggleProduct(row.key, event.target.checked))
  renderCatalog()
  renderDrafts()
})
$('#apply-qty').addEventListener('click', () => {
  if (!positiveInteger($('#batch-qty').value)) return showError('#picker-error', '统一数量必须是正整数')
  if (!drafts.length) return showError('#picker-error', '请先选择至少一款产出')
  drafts.forEach(row => { row.qty = Number($('#batch-qty').value) })
  showError('#picker-error', '')
  renderDrafts()
})
$('#clear-drafts').addEventListener('click', () => {
  drafts = drafts.filter(row => state.outputs.some(output => output.key === row.key))
  renderCatalog()
  renderDrafts()
})
$('#confirm-outputs').addEventListener('click', () => {
  try {
    if (!drafts.length) throw Error('请先选择至少一款产出')
    state.outputs = applyOutputDraft(state.outputs, drafts)
    $('#picker').close()
    renderOutputs()
    renderMaterials()
    renderSummary()
    toast('已更新制作清单，BOM 发料已同步')
  } catch (error) {
    showError('#picker-error', error.message)
    switchPickerTab('drafts')
    $('#drafts [aria-invalid=true]')?.focus()
  }
})
$('#material-form').addEventListener('submit', event => {
  event.preventDefault()
  if (!positiveQuantity($('#extra-qty').value)) return showError('#extra-error', '材料数量须大于 0，最多四位小数')
  const material = materialFor($('#extra-part').value)
  const existing = state.extras.find(row => row.id === material.id)
  if (existing) return showError('#extra-error', '此材料已在补充清单中，请在主单修改数量')
  state.extras.push({ id: material.id, qty: Number($('#extra-qty').value), unit: material.unit, manual: true })
  $('#material-picker').close()
  renderExtras()
  renderSummary()
  toast('已加入补充材料，不影响商品 BOM')
})
$('#extra-part').addEventListener('change', () => { $('#extra-unit').value = materialFor($('#extra-part').value).unit })
$('#supplier').addEventListener('change', () => { state.supplier = $('#supplier').value; updateTarget(); renderSummary() })
$$('input[name=mode]').forEach(input => input.addEventListener('change', () => { state.mode = input.value; updateTarget(); renderSummary() }))
$('#target').addEventListener('change', () => { state.target = $('#target').value; renderSummary() })
$('#confirm-remove').addEventListener('click', () => {
  state.outputs = state.outputs.filter(row => row.key !== removing)
  $('#remove-dialog').close()
  renderOutputs()
  renderMaterials()
  renderSummary()
  toast('已移除该产出及关联发料，其他产出不变')
})
$('#add-outputs').addEventListener('click', openPicker)
$('#add-extra').addEventListener('click', openExtra)
$('#review').addEventListener('click', review)
$('#mobile-review').addEventListener('click', review)
$('#reset').addEventListener('click', () => { reset(); toast('已恢复初始演示') })
$('#design-note').addEventListener('click', () => $('#design-dialog').showModal())
document.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.close) $(`#${button.dataset.close}`).close()
  if (button.hasAttribute('data-open-picker')) openPicker()
  if (button.dataset.scene) reset(button.dataset.scene)
  if (button.dataset.kind) {
    kind = button.dataset.kind
    $$('[data-kind]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === kind)))
    renderCatalog()
  }
  if (button.dataset.pickerTab) switchPickerTab(button.dataset.pickerTab)
  if (button.dataset.removeDraft) { toggleProduct(button.dataset.removeDraft, false); renderCatalog(); renderDrafts() }
  if (button.dataset.removeOutput) { removing = button.dataset.removeOutput; $('#remove-dialog').showModal() }
  if (button.hasAttribute('data-remove-extra')) { state.extras.splice(Number(button.dataset.removeExtra), 1); renderExtras(); renderSummary() }
  if (button.id === 'simulate-create') { $('#review-dialog').close(); toast('模拟完成：正式流程将保存为待发出。本次未创建任何单据。') }
})
reset()
