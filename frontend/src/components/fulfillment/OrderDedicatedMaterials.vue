<template>
  <OrderSection title="本单专用用料" :count="loaded ? `${rows.length} 项` : null">
    <template #summary><span v-if="loading">读取中</span><span v-else-if="loadError || deleteError" class="wf-amber">用料加载／操作失败</span></template>
    <template #header-extra>
      <n-button size="small" text :loading="loading" :disabled="busy || !!draft" @click="load">刷新用料</n-button>
      <n-button v-if="editable" size="small" type="primary" secondary :disabled="!canEdit" @click="openEditor()">添加专用用料</n-button>
    </template>
    <p class="wf-section-description">只登记这个订单单独需要的配件和总数量，不修改通用 BOM，也不预留、扣减库存或生成发料单。</p>
    <n-spin :show="loading">
      <n-alert v-if="loadError" type="error">{{ loadError }} <n-button text @click="load">重新加载</n-button></n-alert>
      <n-alert v-if="deleteError" type="error">{{ deleteError }}</n-alert>
      <n-empty v-if="loaded && !rows.length" description="尚未登记专用用料" class="wf-empty" />
      <div v-else-if="rows.length" class="wf-table-wrap">
        <n-table :bordered="false" class="wf-table dedicated-materials-table">
          <thead><tr><th>配件</th><th>登记数量</th><th>备注</th><th v-if="editable">操作</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td><strong>{{ row.part_name }}</strong><small class="wf-subtext">{{ row.part_id }}</small></td>
              <td>{{ Number(row.quantity) }} {{ row.unit || '' }}</td>
              <td class="dedicated-material-note">{{ row.note || '—' }}</td>
              <td v-if="editable">
                <n-space :wrap="false">
                  <n-button text type="primary" :disabled="!canEdit" @click="openEditor(row)">编辑</n-button>
                  <n-popconfirm :disabled="!canEdit" positive-text="确认移除" negative-text="取消" @positive-click="remove(row)">
                    <template #trigger><n-button text type="error" :disabled="!canEdit">移除</n-button></template>
                    移除 {{ row.part_name }}（{{ row.part_id }}）的登记？不会变动库存。
                  </n-popconfirm>
                </n-space>
              </td>
            </tr>
          </tbody>
        </n-table>
      </div>
    </n-spin>
  </OrderSection>

  <n-modal :show="!!draft" preset="card" :title="draft?.id ? '编辑本单专用用料' : '添加本单专用用料'"
    :mask-closable="!busy" :closable="!busy" :close-on-esc="!busy" style="width:min(540px,calc(100vw - 24px))"
    @update:show="value => { if (!value) closeEditor() }">
    <n-form v-if="draft" label-placement="top">
      <n-form-item label="配件">
        <span v-if="draft.id">{{ draft.part.part_name }} · {{ draft.part.part_id }}</span>
        <n-select v-else :value="draft.part?.part_id || null" :options="partOptions" filterable remote clearable
          placeholder="输入配件编号或名称搜索" :input-props="{ maxlength: 100, 'aria-label': '搜索专用配件' }"
          :disabled="busy" :loading="searching" @search="searchParts" @update:value="selectPart" />
      </n-form-item>
      <n-alert v-if="searchError" type="error">{{ searchError }} <n-button text :disabled="busy" @click="searchParts(lastQuery)">重试</n-button></n-alert>
      <n-form-item :label="`本单用量${draft.part?.unit ? `（${draft.part.unit}）` : ''}`">
        <n-input-number v-model:value="draft.quantity" :min="0" :max="9999999999.9999" :precision="4"
          :input-props="{ 'aria-label': '本单专用用量' }" :disabled="busy" placeholder="填写本单需要的总数量" />
      </n-form-item>
      <n-form-item label="备注">
        <n-input v-model:value="draft.note" type="textarea" :maxlength="500" :disabled="busy" placeholder="可选，例如：本单金色款使用" />
      </n-form-item>
      <n-alert v-if="saveError" type="error">{{ saveError }}</n-alert>
    </n-form>
    <template #footer><n-space justify="end">
      <n-button :disabled="busy" @click="closeEditor">取消</n-button>
      <n-button type="primary" :disabled="!validDraft || !canEdit" :loading="busy" @click="save">保存登记</n-button>
    </n-space></template>
  </n-modal>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NAlert, NButton, NEmpty, NForm, NFormItem, NInput, NInputNumber, NModal, NPopconfirm, NSelect, NSpace, NSpin, NTable, useMessage } from 'naive-ui'
import OrderSection from '@/components/fulfillment/OrderSection.vue'
import { createDedicatedMaterial, deleteDedicatedMaterial, listDedicatedMaterials, searchDedicatedMaterialParts, updateDedicatedMaterial } from '@/api/dedicatedMaterials'

const props = defineProps({ orderId: { type: String, required: true }, editable: Boolean })
const message = useMessage()
const rows = ref([]), loading = ref(false), loaded = ref(false), loadError = ref('')
const draft = ref(null), busy = ref(false), saveError = ref(''), deleteError = ref('')
const found = ref([]), searching = ref(false), searchError = ref(''), lastQuery = ref('')
let searchVersion = 0, unmounted = false

const canEdit = computed(() => props.editable && loaded.value && !loading.value && !loadError.value && !busy.value)
const validDraft = computed(() => !!draft.value?.part && Number.isFinite(draft.value.quantity) && draft.value.quantity > 0)
const partOptions = computed(() => {
  const selected = draft.value?.part
  const parts = selected && !found.value.some(part => part.part_id === selected.part_id) ? [selected, ...found.value] : found.value
  return parts.map(part => ({
    label: `${part.part_id} · ${part.part_name}${part.unit ? `（${part.unit}）` : ''}`,
    value: part.part_id, part, disabled: rows.value.some(row => row.part_id === part.part_id),
  }))
})
function detail(error, fallback) {
  const response = error.response?.data?.detail
  return typeof response === 'string' ? response : fallback
}
async function load() {
  if (loading.value || busy.value) return
  loading.value = true; loadError.value = ''
  try { rows.value = (await listDedicatedMaterials(props.orderId)).data; loaded.value = true }
  catch (error) { loadError.value = detail(error, '专用用料加载失败，请重试') }
  finally { loading.value = false }
}
function resetSearch() {
  ++searchVersion
  found.value = []; searching.value = false; searchError.value = ''; lastQuery.value = ''
}
function openEditor(row = null) {
  if (!canEdit.value) return
  resetSearch()
  saveError.value = ''; deleteError.value = ''
  draft.value = row ? { id: row.id, part: row, quantity: Number(row.quantity), note: row.note || '' }
    : { id: null, part: null, quantity: null, note: '' }
}
function closeEditor() {
  if (busy.value) return
  draft.value = null
  resetSearch()
}
async function searchParts(query) {
  if (!draft.value || draft.value.id || busy.value) return
  const version = ++searchVersion
  lastQuery.value = query.trim(); found.value = []; searchError.value = ''; searching.value = !!lastQuery.value
  if (!lastQuery.value) return
  try {
    const response = await searchDedicatedMaterialParts(props.orderId, lastQuery.value)
    if (version === searchVersion) found.value = response.data
  } catch (error) { if (version === searchVersion) searchError.value = detail(error, '配件搜索失败，请重试') }
  finally { if (version === searchVersion) searching.value = false }
}
function selectPart(optionId, option) {
  if (draft.value && !draft.value.id && !busy.value) draft.value.part = optionId ? option?.part || null : null
}
async function save() {
  if (!canEdit.value || !validDraft.value) return
  busy.value = true; saveError.value = ''
  const { id, part, quantity, note } = draft.value
  const payload = { quantity: String(quantity), note: note.trim() || null }
  try {
    const { data } = id ? await updateDedicatedMaterial(props.orderId, id, payload)
      : await createDedicatedMaterial(props.orderId, { ...payload, part_id: part.part_id })
    if (unmounted) return
    rows.value = id ? rows.value.map(row => row.id === id ? data : row) : [...rows.value, data]
    draft.value = null; resetSearch()
    message.success('本单专用用料已登记，库存未变动')
  } catch (error) { saveError.value = detail(error, '登记保存失败，请核对数量或重试') }
  finally { busy.value = false }
}
async function remove(row) {
  if (!canEdit.value || draft.value) return
  busy.value = true; deleteError.value = ''
  try {
    await deleteDedicatedMaterial(props.orderId, row.id)
    if (unmounted) return
    rows.value = rows.value.filter(item => item.id !== row.id)
    message.success('已移除登记，库存未变动')
  } catch (error) { deleteError.value = detail(error, '登记移除失败，请重试') }
  finally { busy.value = false }
}

onMounted(load)
onBeforeUnmount(() => { unmounted = true; ++searchVersion })
</script>

<style scoped>
.dedicated-materials-table { min-width: 420px; }
.dedicated-material-note { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
