const $ = (id) => document.getElementById(id)
const targetUnit = '条'
const parts = {
  pearl: { id: 'PJ-00128', name: '淡水珍珠 4 mm', color: '米白色', unit: '颗' },
  clasp: { id: 'PJ-00086', name: '龙虾扣 10 mm', color: '浅金色', unit: '个' },
  chain: { id: 'PJ-00347', name: '延长链 5 cm', color: '浅金色', unit: '条' },
  ring: { id: 'PJ-00214', name: '开口圈 4 mm', color: '浅金色', unit: '个' },
  wire: { id: 'PJ-00191', name: '透明串珠线', color: '透明', unit: '米' },
  hook: { id: 'PJ-00402', name: '圆头耳钩', color: '浅金色', unit: '个' },
}
const bom = (...entries) => entries.map(([key, quantity]) => ({ ...parts[key], quantity }))
const initialBom = bom(['pearl', 36], ['clasp', 1])
const sources = [
  { id: 'SP-NK-00319', name: '晨露珍珠项链 · 长款', unit: '条', rows: bom(['pearl', 48], ['clasp', 1], ['chain', 1], ['ring', 2], ['wire', 0.5]) },
  { id: 'SP-NK-00274', name: '素光珍珠项链', unit: '条', rows: bom(['pearl', 32], ['clasp', 1]) },
  { id: 'SP-ER-00156', name: '晨露珍珠耳饰', unit: '对', rows: bom(['pearl', 2], ['hook', 2], ['ring', 4]) },
  { id: 'SP-NK-00322', name: '月白珍珠项链 · 新款', unit: '条', rows: [] },
]

let target = new Map()
let source = null
let draft = []
const dialog = $('copy-dialog')

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function empty(title, description) {
  const node = element('p', '', 'empty')
  node.append(element('strong', title), description)
  return node
}

function matches(item, query) {
  const keyword = query.trim().toLowerCase()
  return item.name.toLowerCase().includes(keyword) || item.id.toLowerCase().includes(keyword)
}

function renderTarget() {
  $('bom-count').textContent = `${target.size} 项`
  const rows = Array.from(target.values()).filter((row) => matches(row, $('bom-search').value))
  $('target-rows').replaceChildren(...rows.map((row) => {
    const tr = element('tr')
    const name = element('td', row.name)
    name.append(element('small', row.id, 'code'))
    tr.append(name, element('td', row.color), element('td', String(row.quantity)), element('td', row.unit))
    return tr
  }))
  if (!rows.length) {
    const cell = element('td', '没有匹配的配件', 'empty')
    cell.colSpan = 4
    $('target-rows').appendChild(element('tr')).append(cell)
  }
}

function announce(text) {
  $('page-status').textContent = text
  $('page-status').hidden = !text
}

function renderSources() {
  const results = sources.filter((item) => matches(item, $('source-search').value))
  $('source-count').textContent = `${results.length} 款`
  $('source-list').replaceChildren(...results.map((item) => {
    const button = element('button', '', 'source-option')
    button.type = 'button'
    button.dataset.id = item.id
    button.setAttribute('aria-pressed', String(item === source))
    const name = element('span')
    name.append(element('strong', item.name), element('small', `${item.id} · 每 1 ${item.unit}`, 'code'))
    button.append(name, element('span', `${item.rows.length} 项`, 'pill'))
    button.addEventListener('click', () => selectSource(item))
    return button
  }))
  if (!results.length) $('source-list').append(empty('没有匹配的饰品', '试试其他名称或编号。'))
}

function selectSource(item) {
  if (item === source) return
  source = item
  $('ack-unit').checked = false
  draft = (source?.rows ?? []).map((row) => ({
    ...row,
    existing: target.get(row.id),
    selected: !target.has(row.id),
  }))
  for (const button of $('source-list').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === source?.id))
  }
  renderPreview()
}

function draftRow(row) {
  const node = element('div', '', 'draft-row')
  const checkbox = element('input')
  checkbox.type = 'checkbox'
  checkbox.checked = row.selected
  checkbox.disabled = Boolean(row.existing)
  checkbox.setAttribute('aria-label', `选择 ${row.name}`)
  const label = element('span', '', 'part-name')
  label.append(element('strong', row.name), element('small', `${row.id} · ${row.color}`))
  node.append(checkbox, label)

  if (row.existing) {
    const skip = element('div', '', 'skip-info')
    skip.append(element('span', '跳过', 'pill'), element('small', `当前 ${row.existing.quantity} ${row.unit} · 来源 ${row.quantity} ${row.unit}`))
    node.append(skip)
  } else {
    const quantity = element('input')
    quantity.type = 'number'
    quantity.inputMode = 'decimal'
    quantity.step = 'any'
    quantity.value = row.quantity
    quantity.setAttribute('aria-label', `${row.name}每${targetUnit}用量`)
    const updateQuantity = () => {
      quantity.disabled = !row.selected
      quantity.setAttribute('aria-invalid', String(row.selected && !validQuantity(row)))
      updateFooter()
    }
    checkbox.addEventListener('change', () => {
      row.selected = checkbox.checked
      updateQuantity()
    })
    quantity.addEventListener('input', () => {
      row.quantity = quantity.valueAsNumber
      updateQuantity()
    })
    const qty = element('label', '', 'qty')
    qty.append(quantity, element('span', row.unit))
    node.append(qty)
  }
  return node
}

function renderPreview() {
  $('source-basis').textContent = source ? `${source.name} · 每 1 ${source.unit}` : ''
  $('unit-note').hidden = !needsUnitCheck()
  if (needsUnitCheck()) {
    $('unit-message').textContent = `来源按「${source.unit}」计量，目标按「${targetUnit}」计量。用量不会自动换算，请按目标每 1 ${targetUnit}核对。`
  }
  $('preview-rows').replaceChildren(...draft.map(draftRow))
  if (!source) $('preview-rows').append(empty('请选择来源饰品', '选中后会在这里预填配件与用量。'))
  else if (!draft.length) $('preview-rows').append(empty('该饰品还没有 BOM 用料', '请选择另一款饰品。'))
  updateFooter()
}

function validQuantity(row) {
  return Number.isFinite(row.quantity) && row.quantity > 0
}

function needsUnitCheck() {
  return Boolean(source && source.unit !== targetUnit && draft.some((row) => !row.existing))
}

function updateFooter() {
  const selected = draft.filter((row) => row.selected)
  const skipped = draft.filter((row) => row.existing).length
  const invalid = selected.some((row) => !validQuantity(row))
  const unconfirmed = needsUnitCheck() && !$('ack-unit').checked
  let note
  if (!source) note = '先选择来源饰品'
  else if (!draft.length) note = '来源暂无用料'
  else if (skipped === draft.length) note = '目标已包含全部配件，无需添加'
  else if (!selected.length) note = '请至少勾选 1 项'
  else if (invalid) note = '用量必须大于 0'
  else if (unconfirmed) note = '请先核对计量单位'
  else note = `用量按目标每 1 ${targetUnit}填写`
  $('selection-count').textContent = `待添加 ${selected.length} 项${skipped ? ` · 跳过 ${skipped} 项` : ''}`
  $('selection-note').textContent = note
  $('apply-copy').disabled = !selected.length || invalid || unconfirmed
}

function openCopy(example = false) {
  source = null
  draft = []
  $('source-search').value = ''
  $('ack-unit').checked = false
  $('target-count').textContent = `当前 BOM ${target.size} 项`
  renderSources()
  if (example) selectSource(sources[0])
  else renderPreview()
  dialog.showModal()
  dialog.querySelector('.dialog-body').scrollTop = 0
}

$('open-copy').addEventListener('click', () => openCopy())
for (const id of ['cancel-copy', 'close-copy']) $(id).addEventListener('click', () => dialog.close())
dialog.addEventListener('close', () => $('open-copy').focus({ preventScroll: true }))
$('bom-search').addEventListener('input', renderTarget)
$('source-search').addEventListener('input', renderSources)
$('ack-unit').addEventListener('change', updateFooter)

$('apply-copy').addEventListener('click', () => {
  updateFooter()
  if ($('apply-copy').disabled) return
  let added = 0
  for (const { selected, existing, ...row } of draft) {
    if (!selected || existing || target.has(row.id)) continue
    target.set(row.id, row)
    added++
  }
  $('bom-search').value = ''
  renderTarget()
  announce(`已从「${source.name}」添加 ${added} 项到当前 BOM。已有配件用量未改动。`)
  dialog.close()
})

function reset() {
  target = new Map(initialBom.map((row) => [row.id, row]))
  $('bom-search').value = ''
  announce('')
  renderTarget()
}

$('reset').addEventListener('click', reset)
reset()
if (new URLSearchParams(location.search).get('preview') === 'dialog') openCopy(true)
