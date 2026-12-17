<template>
  <n-modal
    :show="true" preset="card" :title="kind === 'jewelry' ? '复制到系列' : '批量复制到系列'" class="series-copy-dialog"
    :mask-closable="false" :close-on-esc="!saving && !showUploader && !previewImage" :closable="!saving && !showUploader"
    @update:show="!$event && emit('close')"
  >
    <div class="series-copy-scroll" ref="scrollArea">
      <div v-if="loading" class="series-copy-loading"><n-spin size="small" /> 正在读取复制来源…</div>
      <n-alert v-else-if="previewError" type="error">
        {{ previewError }} <n-button text @click="loadPreview">重新加载</n-button>
      </n-alert>
      <template v-else-if="preview">
        <div class="series-copy-context">
          <div>
            <span class="muted">复制来源</span>
            <strong>{{ preview.source.name }}</strong><small>{{ preview.source.id }}</small>
          </div>
          <div>
            <span class="muted">归到主体</span>
            <strong>{{ preview.root.name }}</strong><small>{{ preview.root.id }}</small>
            <small v-if="!preview.source.style_group">整批保存后成组</small>
          </div>
        </div>
        <div class="series-copy-toolbar">
          <n-checkbox v-model:checked="inheritFees" :disabled="saving">沿用来源的价格和费用</n-checkbox>
          <n-button size="small" :disabled="saving" @click="insertRow(rows.length)">＋ 添加一行</n-button>
        </div>

        <article
          v-for="(row, index) in rows" :key="row.key" :data-series-row="row.key" class="series-copy-row"
          :class="{ 'is-highlighted': highlighted === row.key, 'has-error': errors[row.key] }"
        >
          <header class="series-copy-row-header">
            <strong>第 {{ index + 1 }} 行</strong>
            <div class="series-copy-actions">
              <n-button text :disabled="saving" @click="insertRow(index + 1, row)">复制本行</n-button>
              <n-button text type="error" :disabled="saving || rows.length === 1" @click="removeRow(index)">删除</n-button>
            </div>
          </header>
          <p v-if="errors[row.key]" class="series-copy-error" role="alert">第 {{ index + 1 }} 行：{{ errors[row.key] }}</p>
          <div class="series-copy-fields">
            <div class="series-copy-image">
              <button
                type="button" class="series-copy-image-trigger" :class="{ 'is-empty': !row.image }"
                :disabled="saving" :title="row.image ? '查看大图' : '添加主图'"
                :aria-label="`第 ${index + 1} 行${row.image ? '查看大图' : '添加主图'}`"
                @click="row.image ? (previewImage = row.image) : openUploader(row)"
              >
                <img v-if="row.image" :src="row.image" alt="" />
                <span v-else aria-hidden="true">+</span>
              </button>
              <n-button
                v-if="row.image" class="series-copy-image-delete" type="error" size="small" circle
                :disabled="saving" title="删除主图" :aria-label="`第 ${index + 1} 行删除主图`"
                @click="row.image = null"
              >×</n-button>
            </div>
            <label class="series-copy-field series-copy-name">
              <span>名称 <b>*</b></span>
              <n-input v-model:value="row.name" :disabled="saving" :input-props="{ 'aria-label': `第 ${index + 1} 行名称` }" />
            </label>
            <label class="series-copy-field">
              <span>类目 <b>*</b></span>
              <n-select v-model:value="row.category" :options="categoryOptions" placeholder="选择类目" filterable :disabled="saving" />
            </label>
            <label class="series-copy-field">
              <span>单位 <small class="muted">选填</small></span>
              <n-select
                :value="row.unit" :options="availableUnits" clearable placeholder="未设置" :disabled="saving"
                @update:value="changeUnit(row, $event)"
              />
            </label>
          </div>

          <n-collapse v-model:expanded-names="row.openPanels" class="series-copy-details">
            <n-collapse-item name="bom" :title="materialTitle(row)">
              <div v-if="preview.has_bom && !preview.can_edit_bom" class="series-copy-material-head">
                <n-checkbox v-model:checked="row.copyWholeBom" :disabled="saving">沿用来源的全部用料</n-checkbox>
                <span class="muted">查看明细或调整单项用量需配件权限。</span>
              </div>
              <div v-if="row.bom.length" class="series-copy-material-head">
                <span class="muted">{{ row.unit ? `每 1 ${row.unit}新品的用量` : '用量按新品计量基准填写（未设置单位）' }}</span>
                <div class="series-copy-actions">
                  <n-button text :disabled="saving || selectedCount(row) === row.bom.length" @click="selectMaterials(row, true)">全选</n-button>
                  <n-button text :disabled="saving || !selectedCount(row)" @click="selectMaterials(row, false)">全部取消</n-button>
                </div>
              </div>
              <n-alert v-if="needsUnitCheck(row)" type="warning" class="series-unit-warning">
                来源单位：{{ preview.source.unit?.trim() || '未设置' }} → 新品单位：{{ row.unit || '未设置' }}。用量不会自动换算。<br>
                <n-checkbox v-model:checked="row.unitConfirmed" :disabled="saving">已按新品计量基准核对用量</n-checkbox>
              </n-alert>
              <div v-for="item in row.bom" :key="item.part_id" class="series-copy-material">
                <n-checkbox v-model:checked="item.selected" :disabled="saving">
                  {{ item.name }} <small class="muted">{{ item.part_id }}</small>
                </n-checkbox>
                <div class="series-copy-qty">
                  <n-input
                    v-model:value="item.qty" :disabled="saving || !item.selected"
                    :input-props="{ inputmode: 'decimal', 'aria-label': `第 ${index + 1} 行 ${item.name} 用量` }"
                  />
                  <small>{{ item.unit || '—' }}</small>
                </div>
              </div>
              <span v-if="!preview.has_bom" class="muted">此行不会加入用料。</span>
            </n-collapse-item>
            <n-collapse-item name="fees" :title="`价格和费用 · 已填 ${filledFees(row)} 项`">
              <div class="series-copy-fees">
                <label v-for="[field, label] in feeFields" :key="field" class="series-copy-field">
                  <span>{{ label }}（元）</span>
                  <n-input
                    :value="feeValue(row, field)" :disabled="saving" clearable placeholder="未设置"
                    :input-props="{ inputmode: 'decimal', 'aria-label': `第 ${index + 1} 行${label}` }"
                    @update:value="row.fees[field] = $event"
                  />
                </label>
              </div>
            </n-collapse-item>
          </n-collapse>
        </article>
        <n-button class="series-copy-add" dashed block :disabled="saving" @click="insertRow(rows.length)">＋ 添加一行</n-button>
      </template>
    </div>

    <template #footer>
      <n-alert v-if="saveError" type="error" class="series-save-error">{{ saveError }}</n-alert>
      <div class="series-copy-footer">
        <div class="muted" aria-live="polite">每条独立编号，库存从 0 开始</div>
        <div class="series-copy-actions">
          <n-button :disabled="saving || showUploader" @click="emit('close')">取消</n-button>
          <n-button type="primary" :loading="saving" :disabled="!preview || saving || showUploader" @click="submit">
            创建 {{ rows.length }} 条{{ kind === 'part' ? '配件' : '饰品' }}
          </n-button>
        </div>
      </div>
    </template>
  </n-modal>
  <n-image-group :show="!!previewImage" :src-list="[previewImage]" @update:show="!$event && (previewImage = '')" />
  <ImageUploadModal v-model:show="showUploader" :kind="kind" @uploaded="applyUpload" />
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { NAlert, NButton, NCheckbox, NCollapse, NCollapseItem, NImageGroup, NInput, NModal, NSelect, NSpin } from 'naive-ui'
import { previewSeriesCopy, saveSeriesCopy } from '@/api/seriesCopy'
import { validBomQuantity } from '@/utils/jewelryDetail'
import ImageUploadModal from './ImageUploadModal.vue'

const props = defineProps({
  kind: { type: String, required: true },
  sourceId: { type: String, required: true },
  categoryOptions: { type: Array, required: true },
  unitOptions: { type: Array, required: true },
})
const emit = defineEmits(['close', 'saved'])

const feeFields = props.kind === 'part'
  ? [['wholesale_price', '批发价'], ['purchase_cost', '采购费用'], ['plating_cost', '电镀费用'], ['bead_cost', '穿珠费用'], ['assembly_cost', '组装费']]
  : [['retail_price', '零售价'], ['wholesale_price', '批发价'], ['handcraft_cost', '手工费']]

const preview = ref(null)
const loading = ref(true)
const previewError = ref('')
const rows = ref([])
const inheritFees = ref(true)
const saving = ref(false)
const saveError = ref('')
const errors = ref({})
const highlighted = ref(null)
const scrollArea = ref(null)
const previewImage = ref('')
const showUploader = ref(false)
let uploadKey = null
let sequence = 0

const availableUnits = computed(() => {
  const sourceUnit = preview.value?.source.unit?.trim()
  return sourceUnit && !props.unitOptions.some(option => option.value === sourceUnit)
    ? [...props.unitOptions, { value: sourceUnit, label: sourceUnit }]
    : props.unitOptions
})

async function loadPreview() {
  loading.value = true
  previewError.value = ''
  try {
    preview.value = (await previewSeriesCopy(props.kind, props.sourceId)).data
    rows.value = [newRow()]
    if (preview.value.has_bom) rows.value[0].openPanels.push('bom')
  } catch (error) {
    previewError.value = error.response?.data?.detail || '无法读取复制来源，请重试'
  } finally {
    loading.value = false
  }
}

function newRow(template) {
  const key = ++sequence
  const { source, bom } = preview.value
  const draft = template || {
    name: source.name, category: source.category, unit: source.unit?.trim() || null, image: source.image,
    copyWholeBom: preview.value.has_bom && !preview.value.can_edit_bom,
    fees: {}, bom: bom.map(item => ({ ...item, selected: true, qty: String(item.qty_per_unit) })), openPanels: [],
  }
  const suffix = template || key === 1 ? '副本' : `副本 ${key}`
  return {
    ...draft, key, name: props.kind === 'jewelry' ? draft.name : `${draft.name} · ${suffix}`, unitConfirmed: false,
    fees: { ...draft.fees }, bom: draft.bom.map(item => ({ ...item })), openPanels: [...draft.openPanels],
  }
}

async function revealRow(key, focusName = false) {
  await nextTick()
  const article = scrollArea.value?.querySelector(`[data-series-row="${key}"]`)
  if (!article) return
  const name = article.querySelector('.series-copy-name input')
  if (focusName && name) {
    name.focus({ preventScroll: true })
    name.select()
    // A BOM can be taller than the dialog. Scroll the name into view within its scroll area.
    const offset = article.getBoundingClientRect().top - scrollArea.value.getBoundingClientRect().top
    scrollArea.value.scrollTop += offset - 12
  } else {
    article.querySelector('.series-copy-row-header').scrollIntoView({ block: 'nearest' })
  }
}

function insertRow(index, template) {
  const row = newRow(template)
  rows.value.splice(index, 0, row)
  highlighted.value = row.key
  revealRow(row.key, true)
}

function removeRow(index) {
  const [removed] = rows.value.splice(index, 1)
  delete errors.value[removed.key]
}

function openUploader(row) {
  uploadKey = row.key
  showUploader.value = true
}

function applyUpload(url) {
  const row = rows.value.find(draft => draft.key === uploadKey)
  if (row) row.image = url
}

function changeUnit(row, unit) {
  row.unit = unit
  row.unitConfirmed = false
  if (needsUnitCheck(row) && !row.openPanels.includes('bom')) row.openPanels.push('bom')
}

function selectMaterials(row, selected) {
  row.bom.forEach(item => { item.selected = selected })
}

const selectedCount = row => row.bom.filter(item => item.selected).length
function materialTitle(row) {
  if (!preview.value.has_bom) return '用料 · 来源无用料'
  if (!preview.value.can_edit_bom) return row.copyWholeBom ? '用料 · 沿用全部' : '用料 · 不复制'
  return `用料 · 已选 ${selectedCount(row)}/${row.bom.length} 项`
}
const needsUnitCheck = row => {
  const sourceUnit = preview.value.source.unit?.trim()
  return (row.copyWholeBom || selectedCount(row) > 0) && (!sourceUnit || !row.unit || sourceUnit !== row.unit)
}
const feeValue = (row, field) => row.fees[field] ?? (inheritFees.value ? String(preview.value.source[field] ?? '') : '')
const filledFees = row => feeFields.filter(([field]) => feeValue(row, field).trim()).length

function rowError(row) {
  if (!row.name.trim()) return '请填写名称'
  if (!row.category) return '请选择类目'
  const badQty = row.bom.find(item => item.selected && !validBomQuantity(item.qty.trim().replace(/^\./, '0.')))
  if (badQty) return `「${badQty.name}」的用量须大于 0、小于 1000000，且最多 4 位小数`
  if (needsUnitCheck(row) && !row.unitConfirmed) return '请核对来源和新品的计量单位及用量'
  return ''
}

function showError(index, text) {
  const row = rows.value[index]
  if (row) errors.value[row.key] = [errors.value[row.key], text].filter(Boolean).join('；')
  else saveError.value = text
}

function showFailedRows() {
  const first = rows.value.find(row => errors.value[row.key])
  if (!first) return
  saveError.value = `有 ${Object.keys(errors.value).length} 行需修正，本批尚未创建任何记录。`
  revealRow(first.key)
}

async function submit() {
  if (saving.value || showUploader.value) return
  errors.value = {}
  saveError.value = ''
  rows.value.forEach((row, index) => {
    const error = rowError(row)
    if (error) showError(index, error)
  })
  if (Object.keys(errors.value).length) {
    showFailedRows()
    return
  }

  saving.value = true
  try {
    const { data } = await saveSeriesCopy(props.kind, props.sourceId, {
      root_id: preview.value.root.id,
      source_unit: preview.value.source.unit,
      inherit_fees: inheritFees.value,
      rows: rows.value.map(row => ({
        name: row.name, category: row.category, unit: row.unit, image: row.image,
        unit_confirmed: row.unitConfirmed,
        bom: row.copyWholeBom ? null : row.bom.filter(item => item.selected).map(item => ({ part_id: item.part_id, qty_per_unit: item.qty.trim() })),
        ...Object.fromEntries(Object.entries(row.fees).map(([field, value]) => [field, value.trim() || null])),
      })),
    })
    emit('saved', data)
  } catch (error) {
    const detail = error.response?.data?.detail
    if (Array.isArray(detail)) {
      for (const entry of detail) {
        const [, section, index, field] = entry.loc
        const feeLabel = feeFields.find(([name]) => name === field)?.[1]
        showError(section === 'rows' ? index : null, feeLabel ? `${feeLabel}须为非负数字（最多 7 位小数、11 位整数）` : entry.msg)
      }
    } else if (detail?.row) {
      showError(detail.row - 1, detail.message)
    } else {
      saveError.value = detail || '未能确认保存结果，请核对列表后重试'
    }
    showFailedRows()
  } finally {
    saving.value = false
  }
}

onMounted(loadPreview)
</script>

<style scoped>
.series-copy-dialog { width: min(860px, 96vw); }
.series-copy-scroll { max-height: 70vh; max-height: 70dvh; overflow-y: auto; overscroll-behavior: contain; padding: 2px 4px 12px; }
.series-copy-loading { display: flex; align-items: center; gap: 10px; padding: 14px; }
.series-copy-context { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.series-copy-context > div { background: #f4f7f6; border-radius: 8px; padding: 10px 12px; overflow-wrap: anywhere; }
.series-copy-context strong, .series-copy-context small { display: block; }
.series-copy-context strong { font-size: 15px; }
.muted { color: #666f70; }
.series-copy-toolbar, .series-copy-footer, .series-copy-row-header, .series-copy-material-head {
  display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
}
.series-copy-toolbar { margin: 12px 0; }
.series-copy-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.series-copy-row { border: 1px solid #dfe5e3; border-radius: 10px; padding: 12px; margin-bottom: 12px; }
.series-copy-row.is-highlighted { border-color: #188565; box-shadow: inset 0 0 0 1px #188565; }
.series-copy-row.has-error { border-color: #b42318; box-shadow: inset 0 0 0 1px #b42318; }
.series-copy-fields { display: grid; grid-template-columns: auto minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 1fr); align-items: center; gap: 12px; margin-top: 12px; }
.series-copy-image { position: relative; width: 64px; height: 64px; }
.series-copy-image-trigger {
  display: grid; place-items: center; width: 100%; height: 100%; padding: 0;
  border: 1px solid #eadbc1; border-radius: 10px; overflow: hidden;
  background: linear-gradient(180deg, #fffaf0, #f6eedc); color: #8a5a17;
  font-size: 24px; line-height: 1; cursor: zoom-in;
}
.series-copy-image-trigger.is-empty { border: 1px dashed #d6b98d; cursor: pointer; }
.series-copy-image-trigger img { display: block; width: 100%; height: 100%; object-fit: cover; }
.series-copy-image-trigger:focus-visible { outline: 2px solid #188565; outline-offset: 2px; }
.series-copy-image-trigger:disabled { cursor: not-allowed; opacity: 0.6; }
.series-copy-image-delete { position: absolute; top: 0; right: 0; }
.series-copy-field { display: grid; gap: 4px; min-width: 0; }
.series-copy-field b, .series-copy-error { color: #b42318; }
.series-copy-details { margin-top: 14px; }
.series-copy-fees { display: grid; grid-template-columns: repeat(auto-fit, minmax(126px, 1fr)); gap: 10px; }
.series-unit-warning { margin: 8px 0; }
.series-copy-material { display: flex; justify-content: space-between; align-items: center; gap: 8px; border-top: 1px solid #eef1ef; padding: 6px 0; overflow-wrap: anywhere; }
.series-copy-qty { display: flex; align-items: center; gap: 6px; width: 120px; flex-shrink: 0; }
.series-copy-error { margin: 10px 0 0; }
.series-save-error { margin-bottom: 8px; }
@media (max-width: 620px) {
  .series-copy-dialog { --n-padding-left: 12px !important; --n-padding-right: 12px !important; }
  .series-copy-scroll { max-height: 64vh; max-height: 64dvh; }
  .series-copy-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .series-copy-image, .series-copy-name { grid-column: 1 / -1; }
  .series-copy-qty { width: 100px; }
  .series-copy-footer { justify-content: flex-end; }
}
</style>
