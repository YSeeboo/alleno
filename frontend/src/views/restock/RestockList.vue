<template>
  <main class="restock-page">
    <header>
      <div class="breadcrumb">手工 <span>/</span> 待补货清单</div>
      <h1>待补货清单</h1>
      <p class="intro">按配件汇总待补数量，展开手工单查看备注和登记分批补货。</p>
    </header>

    <dl class="stats">
      <div><dt>待补配件</dt><dd>{{ filteredRows.length }}</dd></div>
      <div><dt>待补来源</dt><dd>{{ totalSourceCount }}</dd></div>
      <div><dt>零库存配件</dt><dd class="danger">{{ zeroStockCount }}</dd></div>
    </dl>

    <div class="toolbar">
      <div class="tabs" role="group" aria-label="补货状态">
        <n-button round :color="ink" :ghost="activeTab !== 'pending'" :aria-pressed="activeTab === 'pending'" aria-controls="restock-pending" @click="activeTab = 'pending'">待补货</n-button>
        <n-button round :color="ink" :ghost="activeTab !== 'history'" :aria-pressed="activeTab === 'history'" aria-controls="restock-history" @click="activeTab = 'history'">补货历史</n-button>
      </div>
      <div v-if="activeTab === 'pending'" class="filters">
        <n-input v-model:value="searchQuery" placeholder="搜索配件名称 / 编号" :input-props="{ 'aria-label': '搜索配件名称或编号' }" clearable class="search">
          <template #prefix><n-icon :component="SearchOutline" /></template>
        </n-input>
        <select v-model="supplierFilter" aria-label="按商家筛选" class="supplier-filter">
          <option value="">全部商家</option>
          <option v-for="name in supplierNames" :key="name" :value="name">{{ name }}</option>
        </select>
        <n-checkbox v-model:checked="onlyZeroStock">仅看零库存</n-checkbox>
      </div>
    </div>

    <section v-show="activeTab === 'pending'" id="restock-pending" aria-label="待补货配件">
      <p v-if="supplierFilter" class="scope">当前只显示「{{ supplierFilter }}」的待补来源。</p>
      <n-spin :show="summaryLoading">
        <div class="table-wrap">
          <div class="table-head part-grid" aria-hidden="true">
            <span>配件</span><span>商家</span><span>待补量</span><span>当前库存</span><span>来源</span><span>操作</span>
          </div>
          <p v-if="!filteredRows.length && !summaryLoading" class="empty">没有符合条件的待补货配件。</p>
          <article v-for="row in filteredRows" :key="row.part_id" class="group">
            <div class="group-head part-grid">
              <div class="part-cell">
                <button
                  type="button" class="expand" :aria-label="`查看${row.part_name}的来源`"
                  :aria-expanded="expandedPartId === row.part_id" :aria-controls="`sources-${row.part_id}`"
                  @click="expandedPartId = expandedPartId === row.part_id ? null : row.part_id"
                >
                  <n-icon :component="ChevronForward" />
                </button>
                <div class="thumb">
                  <n-image v-if="row.part_image" :src="row.part_image" :alt="row.part_name" :width="40" :height="40" object-fit="cover" />
                  <n-icon v-else :component="ImageOutline" size="21" aria-hidden="true" />
                </div>
                <div><strong class="part-title">{{ row.part_name }}</strong><span class="meta number">{{ row.part_id }}</span></div>
              </div>
              <div class="suppliers">
                <span v-for="supplier in row.suppliers" :key="supplier" class="supplier">{{ supplier || '—' }}</span>
              </div>
              <div class="quantity">
                <span class="metric-label">待补量</span><strong class="number">{{ formatQty(row.totalQty) }}</strong>
                <div v-if="row.missingCount" class="meta">{{ row.missingCount }} 条未填写</div>
              </div>
              <div class="stock"><span class="metric-label">当前库存</span><span class="number" :class="{ danger: row.current_stock <= 0 }">{{ formatQty(row.current_stock) }}</span></div>
              <div class="count">
                <span class="metric-label">来源</span><span class="number">{{ row.sources.length }} 单</span>
                <div v-if="row.noteCount && expandedPartId !== row.part_id" class="meta">{{ row.noteCount }} 条备注</div>
              </div>
              <div class="group-action">
                <n-button size="small" :color="ink" ghost @click="openRegistration(row)">一键补齐</n-button>
              </div>
            </div>

            <div v-show="expandedPartId === row.part_id" :id="`sources-${row.part_id}`" class="sources">
              <h2 class="sources-title">来源手工单</h2>
              <div v-for="source in row.sources" :key="source.request_id" class="source">
                <div>
                  <RouterLink v-if="source.handcraft_order_id && canViewHandcraft" class="order-id number" :to="`/handcraft/${encodeURIComponent(source.handcraft_order_id)}`">{{ source.handcraft_order_id }}</RouterLink>
                  <span v-else class="order-id number" :title="source.handcraft_order_id ? '无手工单查看权限' : undefined">{{ source.handcraft_order_id || '—' }}</span>
                  <span class="subline meta">{{ source.supplier_name || '—' }}</span>
                  <time class="meta" :datetime="source.created_at">{{ formatDate(source.created_at) }} 标记</time>
                </div>
                <div class="source-progress">
                  <div v-if="source.qty != null" class="progress-copy number">
                    <strong>待补 {{ formatQty(source.qty) }}</strong>
                    <span class="meta">已补 {{ formatQty(source.restocked_qty) }} / 需求 {{ formatQty(source.demand) }}</span>
                  </div>
                  <div v-else class="meta">未填写差额，请先在手工单填写。<span v-if="source.restocked_qty">已补 {{ formatQty(source.restocked_qty) }}</span></div>
                  <progress v-if="source.qty != null" :value="source.restocked_qty" :max="source.demand" :aria-label="`${source.handcraft_order_id || row.part_id} 补货进度`" />
                </div>
                <n-button size="small" :color="ink" class="source-action" :disabled="source.qty == null" @click="openRegistration(row, source)">登记补货</n-button>
                <p v-if="source.note" class="note"><b>手工单备注</b>{{ source.note }}</p>
              </div>
            </div>
          </article>
        </div>
      </n-spin>
      <p class="results" role="status">当前显示 {{ filteredRows.length }} 个配件 · {{ totalSourceCount }} 条来源</p>
    </section>

    <section v-show="activeTab === 'history'" id="restock-history" aria-label="补货历史">
      <n-spin :show="historyLoading">
        <div class="table-wrap history">
          <table v-if="historyRows.length">
            <thead><tr><th>配件</th><th>手工单</th><th>商家</th><th>本次补货</th><th>登记后待补</th><th>登记时间</th></tr></thead>
            <tbody>
              <tr v-for="row in historyPageRows" :key="`${row.is_legacy}-${row.id}`">
                <td>
                  <strong class="part-title">{{ row.part_name }}</strong><span class="meta number">{{ row.part_id }}</span>
                  <div v-if="row.is_legacy" class="meta">历史完成 · {{ row.source === 'picking' ? '配货模拟' : '手动添加' }} · {{ formatDate(row.created_at) }} 标记</div>
                  <div v-if="row.note" class="meta history-note">备注：{{ row.note }}</div>
                </td>
                <td class="number">
                  <span class="metric-label">手工单</span>
                  <RouterLink v-if="row.handcraft_order_id && canViewHandcraft" :to="`/handcraft/${encodeURIComponent(row.handcraft_order_id)}`">{{ row.handcraft_order_id }}</RouterLink>
                  <span v-else>{{ row.handcraft_order_id || '—' }}</span>
                </td>
                <td><span class="metric-label">商家</span>{{ row.supplier_name || '—' }}</td>
                <td class="number"><span class="metric-label">本次补货</span>{{ formatQty(row.qty) }}</td>
                <td class="number"><span class="metric-label">登记后待补</span>{{ formatQty(row.remaining_qty) }}<span v-if="row.remaining_qty === 0" class="status">已补齐</span></td>
                <td class="number"><span class="metric-label">登记时间</span>{{ formatDateTime(row.completed_at) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else-if="!historyLoading" class="empty">暂无补货历史。</p>
        </div>
      </n-spin>
      <n-pagination v-if="historyRows.length > historyPageSize" v-model:page="historyPage" :page-size="historyPageSize" :item-count="historyRows.length" class="history-pages" />
    </section>

    <n-modal
      v-model:show="registrationOpen" preset="card" :title="registrationTitle" role="dialog" :aria-label="registrationTitle"
      style="width: min(440px, calc(100% - 32px)); border-radius: 10px;"
      :closable="!submitting" :mask-closable="!submitting" :close-on-esc="!submitting"
    >
      <form v-if="registration" @submit.prevent="submitRegistration">
        <p class="dialog-caption">{{ registrationCaption }}</p>
        <div class="dialog-summary">
          <ul v-if="registration.bulk" class="dialog-breakdown">
            <li v-for="source in registration.sources" :key="source.request_id">
              <span>{{ source.handcraft_order_id || '—' }} · {{ source.supplier_name || '—' }}</span>
              <strong class="number">{{ source.qty == null ? '未填写差额' : `补 ${formatQty(source.qty)}` }}</strong>
            </li>
          </ul>
          <template v-else>
            <div class="dialog-totals number">
              <span>需求 {{ formatQty(selectedSource.demand) }}</span>
              <span>已补 {{ formatQty(selectedSource.restocked_qty) }}</span>
              <strong>待补 {{ formatQty(selectedSource.qty) }}</strong>
            </div>
            <p v-if="selectedSource.note" class="note"><b>手工单备注</b>{{ selectedSource.note }}</p>
          </template>
        </div>
        <p v-if="registration.bulk && !validQuantity" class="quantity-hint">有来源未填写差额，请先在对应手工单填写。</p>
        <template v-if="!registration.bulk">
          <label class="quantity-label" for="restock-quantity">本次补货数量</label>
          <div class="quantity-entry">
            <input id="restock-quantity" v-model="batchQuantity" class="number" type="number" inputmode="decimal" min="0.0001" step="0.0001" :max="selectedSource.qty" required placeholder="输入本次数量" aria-describedby="restock-quantity-hint" :disabled="submitting" />
            <n-button :disabled="submitting" @click="batchQuantity = selectedSource.qty">填入待补量</n-button>
          </div>
          <p id="restock-quantity-hint" class="quantity-hint" aria-live="polite">{{ quantityHint }}</p>
        </template>
        <div class="dialog-actions">
          <n-button :disabled="submitting" @click="registrationOpen = false">取消</n-button>
          <n-button attr-type="submit" :color="ink" :disabled="!validQuantity || submitting" :loading="submitting">
            {{ registration.bulk ? '确认补齐' : '确认登记' }}
          </n-button>
        </div>
      </form>
    </n-modal>
  </main>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { NButton, NCheckbox, NIcon, NImage, NInput, NModal, NPagination, NSpin, useMessage } from 'naive-ui'
import { ChevronForward, ImageOutline, SearchOutline } from '@vicons/ionicons5'
import { useAuthStore } from '@/stores/auth'
import { listRestockHistory, listRestockSummary, registerRestock } from '@/api/restock'

const ink = '#1a1d21'
const message = useMessage()
const authStore = useAuthStore()
const canViewHandcraft = computed(() => authStore.hasPermission('handcraft'))
const activeTab = ref('pending')
const summaryRows = ref([])
const summaryLoading = ref(false)
const searchQuery = ref('')
const onlyZeroStock = ref(false)
const supplierFilter = ref('')
const expandedPartId = ref()

const roundQty = (qty) => Number(qty.toFixed(4))
const qtyFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })
const dateFormatter = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' })
const timeFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
const formatQty = (qty) => qty == null ? '—' : qtyFormatter.format(qty)
const formatDate = (ts) => ts ? dateFormatter.format(new Date(ts)) : '—'
const formatDateTime = (ts) => ts ? timeFormatter.format(new Date(ts)) : '—'

const supplierNames = computed(() => {
  const names = new Set(summaryRows.value.flatMap((row) => row.sources.map((source) => source.supplier_name)))
  if (supplierFilter.value) names.add(supplierFilter.value)
  names.delete('')
  return [...names].sort()
})

const filteredRows = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  return summaryRows.value
    .filter((row) => (!onlyZeroStock.value || row.current_stock <= 0) &&
      `${row.part_id} ${row.part_name}`.toLowerCase().includes(query))
    .map((row) => {
      const sources = row.sources.filter((source) => !supplierFilter.value || source.supplier_name === supplierFilter.value)
      const known = sources.filter((source) => source.qty != null)
      return {
        ...row,
        sources,
        suppliers: [...new Set(sources.map((source) => source.supplier_name))],
        totalQty: known.length ? roundQty(known.reduce((total, source) => total + source.qty, 0)) : null,
        missingCount: sources.length - known.length,
        noteCount: sources.filter((source) => source.note).length,
      }
    })
    .filter((row) => row.sources.length)
})
const totalSourceCount = computed(() => filteredRows.value.reduce((sum, row) => sum + row.sources.length, 0))
const zeroStockCount = computed(() => filteredRows.value.filter((row) => row.current_stock <= 0).length)

watch(filteredRows, (rows) => {
  if (expandedPartId.value !== null && !rows.some((row) => row.part_id === expandedPartId.value)) {
    expandedPartId.value = rows[0]?.part_id
  }
})

async function loadSummary() {
  summaryLoading.value = true
  try {
    const { data } = await listRestockSummary()
    summaryRows.value = data.map((row) => ({
      ...row,
      sources: row.sources.map((source) => ({
        ...source,
        supplier_name: source.supplier_name.trim(),
        note: source.note?.trim(),
        demand: source.qty == null ? null : roundQty(source.qty + source.restocked_qty),
      })),
    }))
  } catch {
    // The API client displays the error.
  } finally {
    summaryLoading.value = false
  }
}

const historyRows = ref([])
const historyLoading = ref(false)
const historyPage = ref(1)
const historyPageSize = 50
const historyPageRows = computed(() => historyRows.value.slice((historyPage.value - 1) * historyPageSize, historyPage.value * historyPageSize))

async function loadHistory() {
  historyLoading.value = true
  try {
    const { data } = await listRestockHistory({ limit: 200 })
    historyRows.value = data
    historyPage.value = 1
  } catch {
    // The API client displays the error.
  } finally {
    historyLoading.value = false
  }
}

watch(activeTab, (tab) => {
  if (tab === 'history') loadHistory()
})
onMounted(loadSummary)

const registrationOpen = ref(false)
const registration = ref(null)
const batchQuantity = ref('')
const submitting = ref(false)
const selectedSource = computed(() => registration.value?.sources[0])
const registrationTitle = computed(() => registration.value?.bulk ? '一键补齐' : '登记本次补货')
const registrationCaption = computed(() => {
  if (!registration.value) return ''
  const { partName, sources, bulk, supplier } = registration.value
  return bulk
    ? `${partName} · 将补齐以下 ${sources.length} 条${supplier ? `「${supplier}」的` : ''}待补记录`
    : `${partName} · ${selectedSource.value.handcraft_order_id || '—'} · ${selectedSource.value.supplier_name || '—'}`
})
const validQuantity = computed(() => {
  if (!registration.value) return false
  if (registration.value.bulk) return registration.value.sources.every((source) => source.qty > 0)
  const qty = Number(batchQuantity.value)
  return Number.isFinite(qty) && qty > 0 && qty <= selectedSource.value.qty && qty === roundQty(qty)
})
const quantityHint = computed(() => {
  const max = selectedSource.value?.qty
  if (!validQuantity.value) return `本次补货数量需大于 0，最多可补 ${formatQty(max)}，支持 4 位小数。`
  const remaining = roundQty(max - Number(batchQuantity.value))
  return remaining > 0 ? `本次登记后还待补 ${formatQty(remaining)}` : '本次登记后补齐，将从待补列表移除。'
})

function openRegistration(row, source) {
  registration.value = {
    partName: row.part_name,
    sources: source ? [source] : row.sources,
    bulk: !source,
    supplier: supplierFilter.value,
  }
  batchQuantity.value = ''
  registrationOpen.value = true
}

async function submitRegistration() {
  if (submitting.value || !validQuantity.value) return
  const { sources, bulk } = registration.value
  const items = sources.map((source) => ({
    request_id: source.request_id,
    qty: bulk ? source.qty : Number(batchQuantity.value),
    expected_revision: source.revision,
  }))
  submitting.value = true
  try {
    await registerRestock(items)
    registrationOpen.value = false
    message.success(bulk ? '已补齐所选来源' : '已登记本次补货')
    await loadSummary()
  } catch (err) {
    if (err.response?.status === 400) {
      registrationOpen.value = false
      await loadSummary()
    }
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.restock-page, .dialog-summary, .dialog-caption, .quantity-hint {
  --ink: #1a1d21;
  --muted: #656c76;
  --line: #ecedef;
  --surface: #f8f9fa;
  --positive: #246451;
}
.restock-page { max-width: 1136px; margin: 0 auto; color: var(--ink); container-type: inline-size; }
.breadcrumb, .meta { color: var(--muted); font-size: 12px; }
.breadcrumb span { color: #a1a5ad; padding-inline: 7px; }
h1 { margin: 9px 0 0; font-size: 28px; line-height: 1.25; letter-spacing: -.4px; }
.intro { margin: 6px 0 0; color: var(--muted); font-size: 13px; }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); margin: 22px 0 20px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
.stats > div { min-width: 0; padding: 14px 18px; }
.stats > div + div { border-left: 1px solid var(--line); }
.stats dt { color: var(--muted); font-size: 12px; }
.stats dd { margin: 2px 0 0; font-size: 26px; font-weight: 700; line-height: 1.3; }
.number, .stats dd { font-variant-numeric: tabular-nums; }
.danger { color: #b93842; }
.toolbar, .filters, .tabs { display: flex; flex-wrap: wrap; align-items: center; }
.toolbar { gap: 12px; margin-bottom: 12px; }
.tabs { gap: 6px; }
.filters { gap: 8px; margin-left: auto; }
.search { width: 222px; }
.supplier-filter { width: 132px; height: 34px; padding-inline: 9px; border: 1px solid #e2e4e7; border-radius: 6px; background: #fff; color: var(--ink); font: inherit; cursor: pointer; }
.scope, .results { color: var(--muted); }
.scope { margin: 0 0 8px; font-size: 13px; }
.results { margin: 10px 0 0; font-size: 12px; }
.table-wrap { border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: #fff; }
.part-grid { display: grid; grid-template-columns: minmax(160px, 2.1fr) minmax(110px, 1.3fr) repeat(3, minmax(62px, .65fr)) 88px; align-items: center; gap: 14px; padding-inline: 16px; }
.table-head, .history th { background: var(--surface); color: var(--muted); font-size: 12px; font-weight: 600; }
.table-head { padding-block: 10px; }
.table-head span:last-child, .group-action { text-align: right; }
.group { border-top: 1px solid var(--line); }
.group-head { padding-block: 13px; }
.part-cell { display: flex; align-items: center; gap: 9px; min-width: 0; }
.expand { display: grid; place-items: center; flex: none; width: 24px; height: 30px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--muted); cursor: pointer; }
.expand:hover, .expand[aria-expanded="true"] { background: var(--surface); color: var(--ink); }
.expand[aria-expanded="true"] :deep(svg) { transform: rotate(90deg); }
.thumb { display: grid; place-items: center; flex: none; width: 42px; height: 42px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--muted); overflow: hidden; }
.part-title { display: block; font-weight: 650; overflow-wrap: anywhere; }
.part-cell .meta { overflow-wrap: anywhere; }
.suppliers { display: flex; flex-wrap: wrap; gap: 4px; }
.supplier { padding: 1px 7px; border: 1px solid var(--line); border-radius: 5px; font-size: 12px; overflow-wrap: anywhere; }
.metric-label { display: none; }
.sources { padding: 12px 14px; margin: 0 16px 13px 49px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
.sources-title { margin: 0 0 4px; color: var(--muted); font-size: 12px; font-weight: 600; }
.source { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) auto; align-items: center; gap: 8px 20px; padding-block: 10px; }
.source + .source { border-top: 1px solid var(--line); }
.order-id { font-size: 13px; font-weight: 650; }
.restock-page a { color: #4361a5; text-decoration: none; }
.restock-page a:hover { text-decoration: underline; }
.source .subline { margin-left: 8px; overflow-wrap: anywhere; }
.source time { display: block; margin-top: 2px; }
.progress-copy { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; }
progress { display: block; width: 100%; height: 4px; margin-top: 5px; border: 0; border-radius: 999px; appearance: none; background: #e4e7eb; color: var(--positive); }
progress::-webkit-progress-bar { border-radius: inherit; background: #e4e7eb; }
progress::-webkit-progress-value { border-radius: inherit; background: var(--positive); }
progress::-moz-progress-bar { border-radius: inherit; background: var(--positive); }
.note { grid-column: 1 / -1; margin: 0; padding: 6px 9px; border-radius: 5px; background: #fff; color: #444c55; font-size: 12px; overflow-wrap: anywhere; white-space: pre-wrap; }
.note b { margin-right: 8px; }
.empty { margin: 0; padding: 30px; text-align: center; color: var(--muted); }
.history table { width: 100%; border-collapse: collapse; }
.history th, .history td { padding: 11px 14px; text-align: left; }
.history td { border-top: 1px solid var(--line); }
.history td:not(:first-child) { white-space: nowrap; }
.history td:last-child { color: var(--muted); }
.history-note { white-space: pre-wrap; overflow-wrap: anywhere; }
.history-pages { justify-content: flex-end; margin-top: 12px; }
.status { margin-left: 6px; color: var(--positive); font-size: 12px; }
.dialog-caption { margin: 0 0 14px; color: var(--muted); }
.dialog-summary { padding: 10px 12px; margin: 0 0 14px; border-radius: 8px; background: var(--surface); }
.dialog-summary .note { margin-top: 8px; }
.dialog-totals { display: flex; gap: 8px 20px; flex-wrap: wrap; }
.dialog-breakdown { display: grid; gap: 6px; padding: 0; margin: 0; list-style: none; max-height: 40vh; overflow: auto; }
.dialog-breakdown li { display: flex; justify-content: space-between; gap: 10px; }
.dialog-breakdown strong { flex: none; }
.quantity-label { display: block; margin-bottom: 5px; font-weight: 600; }
.quantity-entry { display: flex; gap: 8px; }
.quantity-entry input { min-width: 0; flex: 1; height: 34px; padding-inline: 10px; border: 1px solid #e2e4e7; border-radius: 6px; font: inherit; }
.expand:focus-visible, .supplier-filter:focus-visible, .quantity-entry input:focus-visible { outline: 2px solid #5273a6; outline-offset: 2px; }
.quantity-hint { min-height: 20px; margin: 5px 0 14px; color: var(--muted); font-size: 12px; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; }

@media (max-width: 768px) {
  .breadcrumb { padding-inline-start: 34px; }
}

@container (max-width: 720px) {
  h1 { font-size: 23px; }
  .stats { margin-block: 16px 14px; }
  .stats > div { padding: 10px 9px; }
  .stats dd { font-size: 21px; }
  .filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; width: 100%; margin-left: 0; }
  .search, .supplier-filter { width: 100%; }
  .supplier-filter { max-width: 132px; }
  .table-head { display: none; }
  .table-head + .group { border-top: 0; }
  .group-head { grid-template-areas: 'part part action' 'suppliers suppliers suppliers' 'quantity stock count'; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; padding: 12px; }
  .part-cell { grid-area: part; gap: 6px; }
  .suppliers { grid-area: suppliers; padding-left: 30px; }
  .quantity { grid-area: quantity; padding-left: 30px; }
  .stock { grid-area: stock; }
  .count { grid-area: count; }
  .quantity, .stock, .count { align-self: start; }
  .group-action { grid-area: action; }
  .metric-label { display: block; color: var(--muted); font-size: 12px; }
  .sources { padding-inline: 9px; margin: 0 12px 12px; }
  .source { grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; }
  .source-progress { grid-column: 1 / -1; grid-row: 2; }
  .source-action { grid-column: 2; grid-row: 1; }
  .history thead { display: none; }
  .history tbody, .history table { display: block; }
  .history tr { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; padding: 11px 12px; }
  .history tr + tr { border-top: 1px solid var(--line); }
  .history td { padding: 0; border: 0; }
  .history td:not(:first-child) { white-space: normal; overflow-wrap: anywhere; }
  .history td:first-child, .history td:last-child { grid-column: 1 / -1; }
  .history .metric-label { display: inline; margin-right: 5px; }
}
</style>
