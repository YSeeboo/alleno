<template>
  <OrderSection title="打样来源" :count="loaded ? `${rows.length} 项` : null">
    <template #summary><span v-if="loading">读取中</span><span v-else-if="listError" class="wf-amber">来源加载失败</span><span v-else-if="rows.some(r => ['unavailable', 'reduced'].includes(r.source_state))" class="wf-amber">原产出已变更，待核对</span></template>
    <template #header-extra>
      <n-button size="small" text :loading="loading" :disabled="busy || !!draft" @click="load">刷新来源</n-button>
      <n-button v-if="editable && typeOptions.length" size="small" type="primary" secondary :disabled="!canEdit" @click="openEditor()">登记打样来源</n-button>
    </template>
    <p class="wf-section-description">只追溯已实际回收的打样产出。不计入本单生产安排，不占库存，也不抵扣交付数量。</p>
    <n-alert v-if="listError" type="error" :bordered="false">{{ listError }}</n-alert>
    <n-empty v-if="loaded && !rows.length && !listError" description="尚未登记打样来源" class="wf-empty" />
    <div v-if="rows.length" class="wf-table-wrap">
      <n-table :bordered="false" class="wf-table sample-source-table">
        <thead><tr><th>来源加工单</th><th>实际产出明细</th><th>登记时整条实收</th><th>备注</th><th v-if="editable">操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id">
          <td>
            {{ typeNames[row.source_type] }} ·
            <router-link v-if="canOpen(row)" :to="{ path: `/${row.source_type}/${encodeURIComponent(row.production_order_id)}`, query: { from_order: orderId } }">{{ row.production_order_id }}</router-link>
            <span v-else>{{ row.production_order_id }}</span>
            <small class="wf-subtext">{{ row.supplier_name }}</small>
          </td>
          <td>{{ row.product_name }}<small class="wf-subtext">{{ row.product_id }} · 明细 #{{ row.source_item_id }}</small></td>
          <td>{{ displayQty(row) }}<small v-if="sourceWarnings[row.source_state]" class="wf-subtext wf-amber">{{ sourceWarnings[row.source_state] }}</small></td>
          <td class="sample-source-note">{{ row.note || '—' }}</td>
          <td v-if="editable"><div class="wf-actions">
            <n-button text type="primary" :disabled="!canEdit" @click="openEditor(row)">编辑备注</n-button>
            <n-popconfirm :disabled="!canEdit" positive-text="确认移除" negative-text="取消" @positive-click="remove(row)">
              <template #trigger><n-button text type="error" :disabled="!canEdit">移除来源</n-button></template>
              仅移除本单对 {{ row.production_order_id }} 明细 #{{ row.source_item_id }} 的引用，不改加工单或库存。
            </n-popconfirm>
          </div></td>
        </tr></tbody>
      </n-table>
    </div>
  </OrderSection>

  <n-modal :show="!!draft" preset="card" :title="draft?.id ? '编辑打样来源备注' : '登记打样来源'"
    :closable="!busy" :mask-closable="!busy" :close-on-esc="!busy" style="width:min(620px,calc(100vw - 24px))"
    @update:show="value => { if (!value) closeEditor() }">
    <n-form v-if="draft" label-placement="top">
      <p v-if="draft.id">{{ sourceLabel(draft.source) }}</p>
      <template v-else>
        <n-form-item label="加工类型">
          <n-select :value="draft.type" :options="typeOptions" :disabled="busy" @update:value="setType" />
        </n-form-item>
        <n-form-item label="搜索已回收的产出">
          <div class="sample-source-search">
            <n-input :value="query" :maxlength="100" :disabled="busy" clearable placeholder="加工单号、商家、产出名称或编号"
              @update:value="setQuery" @keyup.enter="search" />
            <n-button :disabled="busy || !query.trim()" :loading="searching" @click="search">搜索</n-button>
          </div>
        </n-form-item>
        <n-alert v-if="searchError" type="error" :bordered="false">{{ searchError }}</n-alert>
        <n-form-item v-if="options.length" label="选择实际产出明细">
          <n-select v-model:value="selectedId" :disabled="busy" :options="options" placeholder="选择具体产出明细" />
        </n-form-item>
        <p v-else-if="searched" class="wf-muted">未找到有实际回收的产出，请更换关键词。</p>
      </template>
      <n-form-item label="备注（选填）"><n-input v-model:value="draft.note" type="textarea" :maxlength="500" :disabled="busy" placeholder="例如：客户确认的第一版样品" /></n-form-item>
      <n-alert v-if="saveError" type="error" :bordered="false">{{ saveError }}</n-alert>
    </n-form>
    <template #footer><n-space justify="end">
      <n-button :disabled="busy" @click="closeEditor">取消</n-button>
      <n-button type="primary" :loading="busy" :disabled="!canSave" @click="save">保存打样来源</n-button>
    </n-space></template>
  </n-modal>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NAlert, NButton, NEmpty, NForm, NFormItem, NInput, NModal, NPopconfirm, NSelect, NSpace, NTable, useMessage } from 'naive-ui'
import OrderSection from '@/components/fulfillment/OrderSection.vue'
import { createSampleSource, listSampleSources, removeSampleSource, searchSampleSources, updateSampleNote } from '@/api/orderSampleSources'

const props = defineProps({ orderId: { type: String, required: true }, editable: Boolean, sourceTypes: { type: Array, required: true } })
const message = useMessage()
const typeNames = { handcraft: '手工', plating: '电镀' }
const sourceWarnings = { unavailable: '原产出已变更或删除，保留登记快照', reduced: '原产出实收减少，请核对加工单' }
const rows = ref([]), loading = ref(false), loaded = ref(false), listError = ref(''), busy = ref(false)
const draft = ref(null), query = ref(''), selectedId = ref(null), found = ref([])
const searching = ref(false), searched = ref(false), searchError = ref(''), saveError = ref('')
let searchVersion = 0, disposed = false

const typeOptions = computed(() => props.sourceTypes.map(value => ({ value, label: typeNames[value] })))
const canEdit = computed(() => props.editable && loaded.value && !loading.value && !busy.value)
const selected = computed(() => found.value.find(source => source.source_item_id === selectedId.value))
const canSave = computed(() => canEdit.value && (draft.value?.id || !!selected.value))
const canOpen = row => ['current', 'reduced'].includes(row.source_state) && props.sourceTypes.includes(row.source_type)
const displayQty = source => `${Number(source.received)}${source.unit ? ` ${source.unit}` : ''}`
const sourceLabel = source => `${source.production_order_id} · ${source.supplier_name} · #${source.source_item_id} · ${source.product_name}（${source.product_id}）`
const options = computed(() => found.value.map(source => ({
  value: source.source_item_id,
  label: `${sourceLabel(source)} · 实收 ${displayQty(source)}`,
  disabled: rows.value.some(row => row.source_type === source.source_type && row.source_item_id === source.source_item_id),
})))

const detail = (error, fallback) => typeof error.response?.data?.detail === 'string' ? error.response.data.detail : fallback
async function load() {
  if (loading.value || busy.value || draft.value) return
  loading.value = true; listError.value = ''
  try { rows.value = (await listSampleSources(props.orderId)).data; loaded.value = true }
  catch (error) { loaded.value = false; listError.value = detail(error, '打样来源加载失败，请刷新重试') }
  finally { loading.value = false }
}
function clearResults() {
  ++searchVersion
  selectedId.value = null; found.value = []; searching.value = false; searched.value = false; searchError.value = ''
}
function openEditor(row = null) {
  if (!canEdit.value || (!row && !typeOptions.value.length)) return
  clearResults(); query.value = ''; saveError.value = ''
  draft.value = row ? { id: row.id, source: row, note: row.note || '' } : { type: typeOptions.value[0].value, note: '' }
}
function closeEditor() {
  if (busy.value) return
  draft.value = null; clearResults()
}
function setType(value) {
  draft.value.type = value
  clearResults()
}
function setQuery(value) {
  query.value = value
  clearResults()
}
async function search() {
  const term = query.value.trim()
  if (!draft.value || draft.value.id || !term || searching.value || busy.value) return
  clearResults()
  const version = searchVersion
  searching.value = true; saveError.value = ''
  try {
    const { data } = await searchSampleSources(props.orderId, draft.value.type, term)
    if (version === searchVersion) { found.value = data; searched.value = true }
  } catch (error) {
    if (version === searchVersion) searchError.value = detail(error, '打样来源搜索失败，请重试')
  } finally { if (version === searchVersion) searching.value = false }
}
async function save() {
  if (!canSave.value || !draft.value) return
  busy.value = true; saveError.value = ''
  const { id, note } = draft.value
  const source = selected.value
  try {
    const { data } = id ? await updateSampleNote(props.orderId, id, { note: note.trim() || null })
      : await createSampleSource(props.orderId, {
        source_type: source.source_type, source_item_id: source.source_item_id, revision: source.revision, note: note.trim() || null,
      })
    if (disposed) return
    rows.value = id ? rows.value.map(row => row.id === id ? data : row) : [...rows.value, data]
    draft.value = null; clearResults()
    message.success(id ? '打样来源备注已更新' : '打样来源已登记，库存和生产安排未变动')
  } catch (error) { saveError.value = detail(error, '打样来源保存失败，请重试') }
  finally { busy.value = false }
}
async function remove(row) {
  if (!canEdit.value || draft.value) return
  busy.value = true; listError.value = ''
  try {
    await removeSampleSource(props.orderId, row.id)
    if (disposed) return
    rows.value = rows.value.filter(item => item.id !== row.id)
    message.success('已移除本单打样来源')
  } catch (error) { listError.value = detail(error, '移除打样来源失败，请重试') }
  finally { busy.value = false }
}

onMounted(load)
onBeforeUnmount(() => { disposed = true; ++searchVersion })
</script>

<style scoped>
.sample-source-table { min-width: 560px; }
.sample-source-note { white-space: pre-wrap; overflow-wrap: anywhere; }
.sample-source-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; width: 100%; }
</style>
