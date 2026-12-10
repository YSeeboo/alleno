import { PRODUCTS, productImage } from '../batch-add/domain.js'

const $ = selector => document.querySelector(selector)
const parts = PRODUCTS.filter(item => item.kind === 'part').map((item, index) => ({
  ...item,
  id: `PJ-${item.shape === 'chain' ? 'LT' : item.shape === 'pendant' ? 'DZ' : 'X'}-${String(index + 1).padStart(5, '0')}`,
  image: productImage(item),
}))
const partById = new Map(parts.map(part => [part.id, part]))
const records = new Map([
  [parts[0].id, { status: 'pending', qty: '30', note: '下一批手工单用' }],
  [parts[5].id, { status: 'done', qty: '0', note: '已补齐' }],
])

const picker = $('#picker')
const search = $('#search')
const selectedOnly = $('#selected-only')
const catalog = $('#catalog')
const drafts = $('#drafts')
const submitButton = $('#submit-drafts')
const statusText = status => status === 'done' ? '已补过' : '待补货'

function renderRestock() {
  const rows = [...records].reverse().map(([id, record]) => {
    const part = partById.get(id)
    const row = document.createElement('tr')
    row.innerHTML = `<td>${part.name}<small>${id}</small></td><td></td>
      <td><span class="tag ${record.status === 'pending' ? 'tag--pending' : ''}">${statusText(record.status)}</span></td><td></td>`
    row.cells[1].textContent = record.qty === '' ? '未填写' : `${record.qty} ${part.unit}`
    row.cells[3].textContent = record.note || '—'
    return row
  })
  $('#restock-items').replaceChildren(...rows)
  const pending = [...records.values()].filter(record => record.status === 'pending').length
  $('#pending-count').textContent = `待补 ${pending}`
  $('#done-count').textContent = `已补 ${records.size - pending}`
}

function filterCatalog() {
  const query = search.value.trim().toLowerCase()
  let visibleCount = 0
  for (const row of catalog.querySelectorAll('[data-part]')) {
    const part = partById.get(row.dataset.part)
    const matches = `${part.name} ${part.id}`.toLowerCase().includes(query)
    row.hidden = !matches || (selectedOnly.checked && !row.firstElementChild.checked)
    if (!row.hidden) visibleCount++
  }
  $('#catalog-count').textContent = `${visibleCount} 款`
  $('#catalog-empty').hidden = visibleCount > 0
}

function renderCatalog() {
  catalog.innerHTML = parts.map(part => {
    const record = records.get(part.id)
    return `<label class="catalog-row ${record ? 'is-existing' : ''}" data-part="${part.id}">
      <input type="checkbox" aria-label="选择 ${part.name} ${part.id}" ${record ? 'disabled' : ''}>
      <img class="thumb" src="${part.image}" alt="">
      <span class="part-name"><strong>${part.name}</strong><small>${part.id} · ${part.unit}</small></span>
      ${record ? `<span class="tag ${record.status === 'pending' ? 'tag--pending' : ''}">${record.status === 'pending' ? '已在待补清单' : '本单已补过'}</span>` : ''}
    </label>`
  }).join('') + '<div id="catalog-empty" class="empty" role="status">没有符合条件的配件</div>'
  filterCatalog()
}

function updateSelection() {
  const count = drafts.querySelectorAll('.draft-row').length
  $('#draft-count').textContent = `${count} 项`
  $('#draft-empty').hidden = count > 0
  $('#clear-drafts').disabled = count === 0
  submitButton.disabled = count === 0
  submitButton.textContent = count ? `添加 ${count} 项补货配件` : '添加补货配件'
  $('#selection-summary').textContent = `已选 ${count} 项`
  filterCatalog()
}

function addDraft(part) {
  drafts.insertAdjacentHTML('beforeend', `<article class="draft-row" id="draft-${part.id}" data-part="${part.id}">
    <header>
      <img class="thumb" src="${part.image}" alt="">
      <div class="part-name"><strong>${part.name}</strong><small>${part.id}</small></div>
      <button type="button" class="icon" data-remove aria-label="移除 ${part.name}">×</button>
    </header>
    <div class="draft-fields">
      <label><span>差额（选填）</span><span class="amount">
        <input name="qty" type="number" min="0" max="999999.99" step="0.01" inputmode="decimal" placeholder="待填写" aria-label="${part.name} 差额（${part.unit}）"><small>${part.unit}</small>
      </span></label>
      <label><span>备注（选填）</span><input name="note" placeholder="补充说明" aria-label="${part.name} 备注"></label>
    </div>
  </article>`)
}

function openPicker() {
  search.value = ''
  selectedOnly.checked = false
  drafts.querySelectorAll('.draft-row').forEach(row => row.remove())
  renderCatalog()
  updateSelection()
  catalog.scrollTop = drafts.scrollTop = picker.scrollTop = 0
  picker.showModal()
}

function closePicker() {
  if (submitButton.disabled || window.confirm('关闭后将清空本次未添加的配件，确定关闭？')) picker.close()
}

search.addEventListener('input', filterCatalog)
selectedOnly.addEventListener('change', filterCatalog)
catalog.addEventListener('change', event => {
  const row = event.target.closest('[data-part]')
  if (!row || event.target.disabled) return
  row.classList.toggle('is-selected', event.target.checked)
  if (event.target.checked) addDraft(partById.get(row.dataset.part))
  else $(`#draft-${row.dataset.part}`).remove()
  updateSelection()
})
drafts.addEventListener('click', event => {
  if (!event.target.closest('[data-remove]')) return
  const draft = event.target.closest('.draft-row')
  const row = catalog.querySelector(`[data-part="${draft.dataset.part}"]`)
  row.firstElementChild.checked = false
  row.classList.remove('is-selected')
  draft.remove()
  updateSelection()
  const next = drafts.querySelector('[data-remove]') || search
  next.focus({ preventScroll: true })
})
$('#clear-drafts').addEventListener('click', () => {
  drafts.querySelectorAll('.draft-row').forEach(row => row.remove())
  for (const row of catalog.querySelectorAll('.is-selected')) {
    row.firstElementChild.checked = false
    row.classList.remove('is-selected')
  }
  updateSelection()
  search.focus()
})
picker.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', closePicker))
picker.addEventListener('cancel', event => {
  event.preventDefault()
  closePicker()
})
$('#restock-form').addEventListener('submit', event => {
  event.preventDefault()
  const rows = drafts.querySelectorAll('.draft-row')
  if (!rows.length) return
  for (const row of rows) {
    records.set(row.dataset.part, {
      status: 'pending', qty: row.querySelector('[name="qty"]').value,
      note: row.querySelector('[name="note"]').value.trim(),
    })
  }
  renderRestock()
  const result = $('#result')
  result.hidden = false
  result.textContent = `已模拟添加 ${rows.length} 项补货配件。刷新页面可重置演示。`
  picker.close()
  $('#open-picker').focus()
})

$('#open-picker').addEventListener('click', openPicker)
renderRestock()
openPicker()
