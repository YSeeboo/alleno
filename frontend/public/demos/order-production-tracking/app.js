import { candidates, demands, jobs } from './data.js'

const stages = { processing: '加工中', pending: '待发出', completed: '已结清', all: '全部' }
const types = { handcraft: '手工', plating: '电镀' }
const demandById = new Map(demands.map(demand => [demand.id, demand]))
const allJobs = [...jobs, ...candidates]
const byId = id => document.getElementById(id)
const drawer = byId('drawer')
const workspaceTabs = [...document.querySelectorAll('.workspace-tabs a')]
const typeFilter = byId('type-filter')
const stageFilters = byId('stage-filters')
const tracking = byId('tracking-list')
const expanded = new Set(['HC-0216', 'EP-0128'])
let stage = 'processing'
let handcraftNumber = 222
let toastTimer

const quantity = value => new Intl.NumberFormat('zh-CN').format(value)
const product = output => demandById.get(output.demand) || output.product
const received = output => output.receipts.reduce((total, receipt) => total + receipt.quantity, 0)
const remaining = output => Math.max(0, output.planned - received(output) - output.loss)
const available = output => output.planned - output.share - output.others
const ownOutputs = job => job.outputs.filter(output => output.share > 0)
const matchingJobs = () => allJobs.filter(job => ownOutputs(job).length && (typeFilter.value === 'all' || job.type === typeFilter.value))
const unarranged = demand => demand.quantity - allJobs.reduce((total, job) => total + job.outputs
  .filter(output => output.demand === demand.id).reduce((sum, output) => sum + output.share, 0), 0)

function showWorkspacePanel() {
  const panel = location.hash.slice(1) || 'production'
  const selected = workspaceTabs.find(tab => tab.dataset.panel === panel)
  if (!selected) return
  for (const tab of workspaceTabs) {
    const active = tab === selected
    if (active) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
    byId(`panel-${tab.dataset.panel}`).hidden = !active
  }
  document.title = `订单 OR-1042 · ${selected.textContent} Demo · ALLENOP`
}

function renderReviews() {
  const reviews = allJobs.filter(job => job.stage === 'completed').flatMap(job => ownOutputs(job)
    .filter(output => received(output) < output.share + output.others).map(output => ({ job, output })))
  byId('reviews').innerHTML = reviews.length ? `<div class="review-card">
    <span class="review-icon" aria-hidden="true">!</span>
    <div class="review-body"><h3>需核对 <span class="count">${reviews.length}</span></h3>
      ${reviews.map(({ job, output }) => `<div class="review-row">
        <div><strong>${job.id} · ${product(output).name}</strong><p>已结清，整条实收 ${quantity(received(output))}，低于客户计划合计 ${quantity(output.share + output.others)}${product(output).unit}；本单份额 ${quantity(output.share)}${product(output).unit}${output.others ? '，请核对实际归属' : ''}。</p></div>
        <button class="text-button" type="button" data-action="source" data-id="${job.id}">查看回货 <span aria-hidden="true">→</span></button>
      </div>`).join('')}
    </div></div>` : ''
}

function outputRow(job, output) {
  const item = product(output)
  const last = output.receipts.at(-1)
  const wait = job.stage === 'processing' ? `${quantity(remaining(output))} ${item.unit}` : '—'
  return `<tr>
    <th scope="row"><span class="output-name">${item.name}</span><span class="output-ref">${item.code}${item.parent ? ` · 用于 ${item.parent}` : ''}</span><span class="purpose">${item.purpose}</span></th>
    <td><span class="mobile-label">本单计划</span><strong class="share">${quantity(output.share)} ${item.unit}</strong></td>
    <td><span class="mobile-label">整条实收 / 计划</span><strong>${quantity(received(output))}</strong><span class="muted"> / ${quantity(output.planned)} ${item.unit}</span></td>
    <td><span class="mobile-label">整条待回收</span><strong class="${job.stage === 'processing' && remaining(output) ? 'wait' : ''}">${wait}</strong></td>
    <td><span class="mobile-label">最近回货（整条）</span>${last ? `<span>${last.date}</span><small class="last-qty">+${quantity(last.quantity)} ${item.unit}</small>` : '<span class="muted">暂无</span>'}</td>
  </tr>`
}

function jobCard(job) {
  const outputs = ownOutputs(job)
  return `<article class="job">
    <button class="source-button text-button" type="button" data-action="source" data-id="${job.id}" aria-label="查看加工原单 ${job.id}">查看原单 <span aria-hidden="true">↗</span></button>
    <details data-id="${job.id}" ${expanded.has(job.id) ? 'open' : ''}>
      <summary><span class="chevron" aria-hidden="true">›</span><span class="badge ${job.type}">${types[job.type]}</span><strong class="job-id">${job.id}</strong>
        <span class="job-info">${job.vendor}<span aria-hidden="true"> · </span>${job.sent ? `${job.sent} 发出` : '尚未发出'}</span>${stage === 'all' ? `<span class="badge job-stage">${stages[job.stage]}</span>` : ''}<span class="job-count">本单 ${outputs.length} 项</span></summary>
      <table aria-label="${job.id} 本单产出">
        <thead><tr><th scope="col">产出 / 用途</th><th scope="col">本单计划</th><th scope="col">整条实收 / 计划</th><th scope="col">整条待回收</th><th scope="col">最近回货（整条）</th></tr></thead>
        <tbody>${outputs.map(output => outputRow(job, output)).join('')}</tbody>
      </table>
    </details>
  </article>`
}

function renderTracking(restoreStageFocus = false) {
  const jobs = matchingJobs()
  const visible = jobs.filter(job => stage === 'all' || job.stage === stage)
  stageFilters.innerHTML = Object.entries(stages).map(([key, label]) => `<button type="button" data-action="stage" data-id="${key}" aria-pressed="${key === stage}">${label} <span class="count">${jobs.filter(job => key === 'all' || job.stage === key).length}</span></button>`).join('')
  tracking.innerHTML = visible.length ? visible.map(jobCard).join('') : '<p class="empty">当前筛选下没有已关联的加工单。</p>'
  byId('status').textContent = `${stages[stage]}：${visible.length} 张加工单`
  if (restoreStageFocus) stageFilters.querySelector('[aria-pressed="true"]').focus()
}

function openDrawer(label, title, body) {
  drawer.innerHTML = `<header class="drawer-head"><div><p class="eyebrow">${label}</p><h2 id="drawer-title">${title}</h2></div>
    <button class="button secondary" type="button" data-action="close" autofocus>关闭</button></header>${body}`
  if (!drawer.open) drawer.showModal()
}

function showSource(job) {
  const outputs = ownOutputs(job)
  openDrawer('加工原单 · 模拟摘要', `${job.id} · ${job.vendor}`, `
    <div class="drawer-meta"><span class="badge ${job.type}">${types[job.type]}</span><strong>${stages[job.stage]}</strong><span>${job.sent ? `${job.sent} 发出` : '尚未发出'}</span></div>
    <p class="drawer-note">下方回货是原加工明细的整条记录，没有自动分摊给本订单。</p>
    ${outputs.map(output => {
      const item = product(output)
      return `<section class="drawer-card"><h3>${item.name}</h3><p class="muted">${item.code} · ${item.purpose}</p>
        <dl class="metrics"><div><dt>本单计划</dt><dd class="share">${quantity(output.share)} ${item.unit}</dd></div><div><dt>整条计划</dt><dd>${quantity(output.planned)} ${item.unit}</dd></div><div><dt>整条实收</dt><dd>${quantity(received(output))} ${item.unit}</dd></div><div><dt>整条损耗</dt><dd>${quantity(output.loss)} ${item.unit}</dd></div></dl>
        <h4>整条回货记录</h4>${output.receipts.length ? `<ul class="receipt-list">${[...output.receipts].reverse().map(receipt => `<li><span>${receipt.date}</span><strong>+${quantity(receipt.quantity)} ${item.unit}</strong></li>`).join('')}</ul>` : '<p class="muted">尚无回货记录。</p>'}</section>`
    }).join('')}`)
}

function showRecords() {
  openDrawer('订单资料', '辅助记录', `
    <details class="record"><summary>BOM 配件备料</summary><ul>${demands.filter(demand => demand.purpose === '配件备料').map(demand => `<li>${demand.parent} → ${demand.name}（${demand.code}），需求 ${demand.quantity} ${demand.unit}</li>`).join('')}</ul></details>
    <details class="record"><summary>本单专用用料</summary><p>示例：专用延长扣 10 个，客户要求。仅供备料核对。</p></details>
    <details class="record"><summary>打样来源</summary><p>示例：EP-0116 回收的浅金色样品，客户确认作为颜色参考。</p></details>
    <details class="record"><summary>旧批次与关联记录</summary><p>本示例暂无需要核对的旧关联。</p></details>`)
}

function showArrange() {
  openDrawer('订单操作', '安排生产', `<div class="arrange-modes" role="group" aria-label="安排方式">
    <button class="button secondary" type="button" data-action="arrange-mode" data-id="link" aria-pressed="true">关联已有加工单</button>
    <button class="button secondary" type="button" data-action="arrange-mode" data-id="create" aria-pressed="false">安排手工制作</button>
  </div><div id="arrange-body"></div>`)
  renderArrangeForm('link')
}

function renderArrangeForm(mode) {
  const link = mode === 'link'
  const choices = link ? demands : demands.filter(demand => demand.purpose === '商品制作')
  byId('arrange-body').innerHTML = `<form id="arrange-form" data-mode="${mode}">
    <label>订单需求 <select name="demand">${choices.map(demand => `<option value="${demand.id}" ${demand.id === 'gold' ? 'selected' : ''}>${demand.name} · ${demand.code}</option>`).join('')}</select></label>
    <p id="demand-help" class="drawer-note"></p>
    ${link ? `<label>查找加工单 <input name="search" type="search" autocomplete="off" placeholder="例如 EP-0005"></label><p class="hint">可搜索 EP-0005 对比白K与金色。</p><div id="candidate-list" aria-live="polite"></div>` : '<label>手工商家 <select name="vendor"><option>拾光手作</option><option>青禾工坊</option></select></label>'}
    <div class="form-footer"><label>本次安排数量 <input name="quantity" type="number" min="1" step="1" required></label>
    <button class="button primary" type="submit">${link ? '确认关联' : '建立待发出计划'}</button></div>
    <p id="form-error" class="form-error" role="alert"></p>
  </form>`
  updateArrangeForm()
}

function candidateRows(demand, search) {
  return allJobs.filter(job => job.stage !== 'completed' && job.id.toLowerCase().includes(search)).flatMap(job => job.outputs
    .filter(output => available(output) > 0 && (search || output.demand === demand.id)).map(output => ({ job, output })))
}

function updateQuantityLimit() {
  const form = byId('arrange-form')
  const demand = demandById.get(form.elements.demand.value)
  const choice = form.querySelector('[name="candidate"]:checked')?.value
  const source = choice && allJobs.flatMap(job => job.outputs).find(output => output.id === choice)
  const limit = form.dataset.mode === 'link' ? (source ? Math.min(unarranged(demand), available(source)) : 0) : unarranged(demand)
  form.elements.quantity.max = limit
  form.elements.quantity.disabled = limit <= 0
  form.querySelector('[type="submit"]').disabled = limit <= 0
  form.elements.quantity.value = limit > 0 ? limit : ''
  byId('form-error').textContent = ''
}

function updateArrangeForm() {
  const form = byId('arrange-form')
  const demand = demandById.get(form.elements.demand.value)
  byId('demand-help').textContent = `${demand.purpose}${demand.parent ? ` · ${demand.parent}` : ''} · 尚可安排 ${unarranged(demand)} ${demand.unit}`
  if (form.dataset.mode === 'link') {
    const search = form.elements.search.value.trim().toLowerCase()
    const rows = candidateRows(demand, search)
    const firstMatch = rows.find(({ output }) => output.demand === demand.id)
    byId('candidate-list').innerHTML = rows.length ? rows.map(({ job, output }) => {
      const match = output.demand === demand.id
      const item = product(output)
      return `<label class="candidate ${match ? '' : 'mismatch'}"><input type="radio" name="candidate" value="${output.id}" ${match ? '' : 'disabled'} ${firstMatch?.output === output ? 'checked' : ''}>
        <span><strong>${job.id} · ${job.vendor}</strong><small>${job.type === 'plating' ? '收回' : '产出'}：${item.name}（${item.code}）</small>
        <small>${match ? `可分配 ${available(output)} ${item.unit} · ${stages[job.stage]}` : `配件或商品编号不符：本单需求 ${demand.code}`}</small></span></label>`
    }).join('') : '<p class="empty compact">没有找到可分配的产出。</p>'
  }
  updateQuantityLimit()
}

function saveArrangement(form) {
  const demand = demandById.get(form.elements.demand.value)
  const amount = form.elements.quantity.valueAsNumber
  let job
  if (!Number.isInteger(amount) || amount < 1 || amount > unarranged(demand)) {
    byId('form-error').textContent = '请填写未安排需求内的正整数。'
    return
  }
  if (form.dataset.mode === 'link') {
    const outputId = form.querySelector('[name="candidate"]:checked')?.value
    job = allJobs.find(row => row.outputs.some(output => output.id === outputId))
    const output = job?.outputs.find(row => row.id === outputId)
    if (!output || output.demand !== demand.id || amount > available(output)) {
      byId('form-error').textContent = '请选择匹配且有足够余量的产出。'
      return
    }
    output.share += amount
  } else {
    const id = `HC-${String(handcraftNumber++).padStart(4, '0')}`
    job = { id, type: 'handcraft', vendor: form.elements.vendor.value, stage: 'pending', sent: null,
      outputs: [{ id, demand: demand.id, planned: amount, share: amount, others: 0, loss: 0, receipts: [] }] }
    allJobs.unshift(job)
  }
  drawer.close()
  typeFilter.value = 'all'
  stage = job.stage
  expanded.add(job.id)
  renderTracking()
  const toast = byId('toast')
  toast.textContent = `${job.id} 已记录本单计划 ${amount} ${demand.unit}（模拟）`
  byId('status').textContent = toast.textContent
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.hidden = true }, 4500)
}

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const { action, id } = button.dataset
  if (action === 'stage') { stage = id; renderTracking(true) }
  if (action === 'source') showSource(allJobs.find(job => job.id === id))
  if (action === 'records') showRecords()
  if (action === 'arrange') showArrange()
  if (action === 'close') drawer.close()
  if (action === 'arrange-mode') {
    drawer.querySelectorAll('[data-action="arrange-mode"]').forEach(option => option.setAttribute('aria-pressed', String(option === button)))
    renderArrangeForm(id)
  }
})

tracking.addEventListener('toggle', event => {
  const group = event.target
  if (group.tagName !== 'DETAILS' || !group.isConnected) return
  if (group.open) expanded.add(group.dataset.id)
  else expanded.delete(group.dataset.id)
}, true)
typeFilter.addEventListener('change', () => renderTracking())
drawer.addEventListener('change', event => {
  if (event.target.name === 'demand') updateArrangeForm()
  if (event.target.name === 'candidate') updateQuantityLimit()
})
drawer.addEventListener('input', event => {
  if (event.target.name === 'search') updateArrangeForm()
})
drawer.addEventListener('submit', event => {
  if (event.target.id !== 'arrange-form') return
  event.preventDefault()
  saveArrangement(event.target)
})

renderReviews()
renderTracking()
showWorkspacePanel()
window.addEventListener('hashchange', showWorkspacePanel)
