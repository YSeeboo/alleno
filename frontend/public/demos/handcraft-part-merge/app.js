const $ = id => document.getElementById(id)
const samples = [
  { id: 1, code: 'PJ-00128', name: '淡水珍珠 4 mm', color: '米白色', unit: '颗', qty: 120 },
  { id: 2, code: 'PJ-00128', name: '淡水珍珠 4 mm', color: '米白色', unit: '颗', qty: 80 },
  { id: 3, code: 'PJ-00128', name: '淡水珍珠 4 mm', color: '米白色', unit: '颗', qty: 50 },
  { id: 4, code: 'PJ-00129', name: '淡水珍珠 4 mm', color: '粉色', unit: '颗', qty: 30 },
  { id: 5, code: 'PJ-00214', name: '开口圈 4 mm', color: '浅金色', unit: '个', qty: 60 },
  { id: 6, code: 'PJ-00214', name: '开口圈 4 mm', color: '浅金色', unit: '个', qty: 40 },
  { id: 7, code: 'PJ-00191', name: '透明串珠线', color: '透明', unit: '米', qty: 12.5 },
  { id: 8, code: 'PJ-00191', name: '透明串珠线', color: '透明', unit: '卷', qty: 1 },
  { id: 9, code: 'PJ-00347', name: '延长链 5 cm', color: '浅金色', unit: '条', qty: 30, picked: true },
  { id: 10, code: 'PJ-00347', name: '延长链 5 cm', color: '浅金色', unit: '条', qty: 20 },
]

const dialog = $('merge-dialog')
let rows = samples.slice()
let preview = []
let selected = new Set()
let opener = null
let recentlyMerged = new Set()

function el(tag, text = '', className = '') {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}

function button(label, className, onClick) {
  const node = el('button', label, className)
  node.type = 'button'
  node.addEventListener('click', onClick)
  return node
}

const keyOf = row => JSON.stringify([row.code, row.unit])
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })
const total = entries => entries.reduce((sum, row) => sum + Math.round(row.qty * 10000), 0) / 10000
const protectedReason = row => row.picked ? '已配货' : row.weighed ? '已称重' : row.linked ? '关联订单' : ''

function getGroups() {
  const groups = new Map()
  for (const row of rows) {
    const key = keyOf(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.entries()].map(([key, entries]) => ({
    key, entries, leader: entries[0],
    isEligible: entries.length > 1 && !entries.some(protectedReason),
    isProtected: entries.length > 1 && entries.some(protectedReason),
  }))
}

function showStatus(text = '') {
  $('success').textContent = text
  $('success').hidden = !text
}

function render() {
  const groups = getGroups()
  const byKey = new Map(groups.map(group => [group.key, group]))
  const count = groups.filter(group => group.isEligible).length
  $('stat-rows').textContent = rows.length
  $('row-count').textContent = `${rows.length} 行`
  $('stat-groups').textContent = count
  $('button-count').textContent = count
  $('open-all').disabled = count === 0
  $('summary-title').textContent = count ? `发现 ${count} 组可合并的配件` : '当前没有可合并的配件'
  const unitsByCode = new Map()
  for (const row of rows) {
    if (!unitsByCode.has(row.code)) unitsByCode.set(row.code, new Set())
    unitsByCode.get(row.code).add(row.unit)
  }

  $('part-rows').replaceChildren(...rows.map(row => {
    const group = byKey.get(keyOf(row))
    const tr = el('tr', '', group.isEligible ? 'eligible-row' : '')
    tr.dataset.row = row.id
    const part = el('td', '', 'part-cell')
    part.append(el('strong', row.name), el('small', `${row.code} · 明细 #${row.id}`, 'code'))
    const action = el('td', '', 'action-cell')
    if (recentlyMerged.has(row.id)) {
      action.append(el('span', '已合并', 'tag green'))
    } else if (group.isEligible && group.leader === row) {
      const trigger = button(`合并此配件 · ${group.entries.length} 行`, 'button row-button', (event) => openMerge([group], event.currentTarget))
      trigger.setAttribute('aria-label', `合并此配件：${row.name} ${row.code}`)
      action.append(trigger)
    } else if (group.isEligible) {
      action.append(el('span', `同组 · 明细 #${group.leader.id}`, 'tag green'))
    } else if (group.isProtected) {
      const reason = protectedReason(row)
      action.append(el('span', reason ? `${reason} · 保留` : '同组有受保护明细 · 保留', 'tag amber'))
    } else if (unitsByCode.get(row.code).size > 1) {
      action.append(el('span', '单位不同 · 分开保留', 'tag'))
    } else {
      action.append(el('span', '—', 'muted'))
    }
    tr.append(part, el('td', row.color, 'color-cell'), el('td', fmt.format(row.qty), 'numeric'), el('td', row.unit), action)
    return tr
  }))
}

function updateFooter() {
  const chosen = preview.filter(group => selected.has(group.key))
  const before = chosen.reduce((count, group) => count + group.entries.length, 0)
  $('preview-count').textContent = chosen.length ? `已选 ${chosen.length} 组 · ${before} 行 → ${chosen.length} 行` : '请选择要合并的配件'
  $('apply').disabled = chosen.length === 0
}

function openMerge(groups, trigger, bulk = false) {
  if (!groups.length || dialog.open) return
  preview = groups
  selected = new Set(groups.map(group => group.key))
  opener = trigger
  $('dialog-title').textContent = bulk ? '合并相同配件' : '合并此配件'
  $('protected-note').hidden = !bulk
  $('protected-note').textContent = '其他明细保持原样：不同单位不合计，已有配货记录的组不参与。'

  $('preview-rows').replaceChildren(...groups.map(group => {
    const { leader, entries, key } = group
    const card = el('section', '', 'preview-card')
    const head = el('div', '', 'preview-head')
    const item = el('div', '', 'preview-item')
    const name = el('span')
    name.append(el('strong', leader.name), el('small', `${leader.code} · ${leader.color} · 单位：${leader.unit}`, 'code'))
    if (bulk) {
      const check = el('input')
      check.type = 'checkbox'
      check.checked = true
      check.setAttribute('aria-label', `选择合并 ${leader.name} ${leader.code}`)
      check.addEventListener('change', () => {
        if (check.checked) selected.add(key)
        else selected.delete(key)
        card.classList.toggle('unchecked', !check.checked)
        updateFooter()
      })
      item.append(check)
    }
    item.append(name)
    head.append(item, el('span', `${entries.length} 行 → 1 行`, 'tag green'))

    const comparison = el('div', '', 'comparison')
    const before = el('div', '', 'before')
    before.append(el('h3', '合并前'))
    const list = el('ul')
    for (const row of entries) {
      const entry = el('li')
      entry.append(el('span', `明细 #${row.id}`, 'muted'), el('strong', `${fmt.format(row.qty)} ${row.unit}`))
      list.append(entry)
    }
    before.append(list)
    const after = el('div', '', 'after')
    after.append(el('h3', '合并后'), el('strong', `${fmt.format(total(entries))} ${leader.unit}`, 'total'), el('small', `保留明细 #${leader.id}`))
    comparison.append(before, el('span', '→', 'arrow'), after)
    card.append(head, comparison)
    return card
  }))
  updateFooter()
  dialog.showModal()
  dialog.querySelector('.dialog-body').scrollTop = 0
}

$('open-all').addEventListener('click', event => openMerge(getGroups().filter(group => group.isEligible), event.currentTarget, true))
for (const id of ['cancel', 'close']) $(id).addEventListener('click', () => dialog.close())
dialog.addEventListener('close', () => (opener?.isConnected && !opener.disabled ? opener : $('materials-title')).focus({ preventScroll: true }))

$('apply').addEventListener('click', () => {
  const chosen = preview.filter(group => selected.has(group.key))
  if (!chosen.length) return
  const selectedRows = new Map(chosen.map(group => [group.key, group]))
  const before = rows.length
  for (const group of chosen) recentlyMerged.add(group.leader.id)
  rows = rows.flatMap(row => {
    const group = selectedRows.get(keyOf(row))
    return !group ? [row] : row.id === group.leader.id ? [{ ...row, qty: total(group.entries) }] : []
  })
  render()
  showStatus(chosen.length === 1
    ? `已合并「${chosen[0].leader.name}」：${chosen[0].entries.length} 行 → 1 行，合计 ${fmt.format(total(chosen[0].entries))} ${chosen[0].leader.unit}。`
    : `已合并 ${chosen.length} 组，发出配件明细由 ${before} 行整理为 ${rows.length} 行。`)
  dialog.close()
})

$('reset').addEventListener('click', () => {
  rows = samples.slice()
  recentlyMerged.clear()
  showStatus()
  render()
})

render()
if (new URLSearchParams(location.search).get('preview') === 'dialog') openMerge(getGroups().filter(group => group.isEligible).slice(0, 1), $('open-all'))
