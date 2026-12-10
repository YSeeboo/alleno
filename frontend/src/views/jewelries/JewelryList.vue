<template>
  <div class="jewelries-page">
    <!-- Page Header -->
    <div class="page-top">
      <div class="page-crumbs">商品 / 饰品管理</div>
      <div class="title-row">
        <h1 class="page-title">饰品管理<span class="title-count">共 {{ rows.length }} 件饰品 · {{ groupCount }} 个款式组</span></h1>
        <div class="top-actions">
          <n-button v-if="canUseStructures" class="btn-outline" @click="router.push('/jewelry-structures')">结构批量创建</n-button>
          <n-button class="btn-ink" @click="openCreate">新增饰品</n-button>
        </div>
      </div>
    </div>

    <!-- Stat Strip -->
    <div class="stat-strip">
      <div class="stat-card"><div class="stat-label">饰品总数</div><div class="stat-value mono">{{ rows.length }}</div></div>
      <div class="stat-card"><div class="stat-label">低库存预警</div><div class="stat-value mono" :class="{ 'stat-danger': lowStockCount > 0 }">{{ lowStockCount }}</div></div>
      <div class="stat-card"><div class="stat-label">已停用</div><div class="stat-value mono">{{ inactiveCount }}</div></div>
    </div>

    <!-- Filter Row -->
    <div class="filter-row">
      <div class="chip-group">
        <button v-for="chip in categoryChips" :key="chip.value ?? '__all__'" class="chip"
          :class="{ 'chip-active': filterCategory === chip.value }" @click="selectCategory(chip.value)">{{ chip.label }}</button>
      </div>
      <div class="search-wrap">
        <n-input v-model:value="searchName" placeholder="搜索饰品名称" clearable :style="{ width: isMobile ? '100%' : '240px' }" @update:value="debouncedLoad" />
      </div>
      <n-select
        v-model:value="filterStatus"
        :options="statusOptions"
        clearable
        placeholder="筛选状态"
        :style="{ width: isMobile ? '100%' : '130px' }"
        @update:value="load()"
      />
    </div>

    <!-- Table -->
    <n-spin :show="loading">
      <div class="table-wrap" v-if="tableData.length > 0 || loading">
        <n-data-table :columns="columns" :data="tableData" :bordered="false" :scroll-x="1120" :row-key="(r) => r.id" :row-props="tableRowProps" />
      </div>
      <n-empty v-else-if="!loading" description="暂无数据" style="margin: 40px 0;" />
      <p v-if="groupCount" class="group-hint">
        <ChevronForward class="group-hint-icon" aria-hidden="true" />点击编号左侧的小箭头，展开或收起同系列饰品。
      </p>
    </n-spin>

    <!-- Create / Edit Modal -->
    <n-modal v-model:show="showModal" preset="card" :title="modalTitle" :style="{ width: isMobile ? '95vw' : '480px' }">
      <form @submit.prevent="save">
      <n-alert
        v-if="copySourceId"
        type="warning"
        style="margin-bottom: 12px;"
      >
        从 <b>{{ copySourceId }} {{ copySourceName }}</b> 复制（含 BOM 配件清单）。类目和单位预填源饰品，可分别设置。
      </n-alert>
      <n-form ref="formRef" :model="form" label-placement="left" label-width="100">
        <n-form-item label="名称" path="name" :rule="{ required: true, message: '请输入名称' }">
          <n-input v-model:value="form.name" />
        </n-form-item>
        <n-form-item label="图片">
          <n-space vertical style="width: 100%;">
            <n-space align="center" style="width: 100%;">
              <n-input v-model:value="form.image" placeholder="上传后自动填充，也可手动输入 URL" />
              <n-button @click="openImageModal(editingId)">上传图片</n-button>
            </n-space>
            <n-image
              v-if="form.image"
              :src="form.image"
              alt="饰品图片"
              :width="72"
              :height="72"
              object-fit="cover"
              style="border-radius: 12px; border: 1px solid #ffd6d6; overflow: hidden; display: block; cursor: zoom-in;"
            />
          </n-space>
        </n-form-item>
        <n-form-item
          label="类目"
          path="category"
          :rule="{ required: true, message: '请选择饰品类型', trigger: 'change' }"
        >
          <n-select v-model:value="form.category" :options="categoryOptions" clearable placeholder="例如：耳饰、项链" />
        </n-form-item>
        <p class="form-hint">类目用于分类和筛选；修改类目不会改变编号或单位。</p>
        <n-form-item label="颜色"><n-input v-model:value="form.color" /></n-form-item>
        <n-form-item label="计量单位" path="unit" :rule="{ required: true, message: '请选择计量单位', trigger: 'change' }">
          <n-select v-model:value="form.unit" :options="unitOptions" placeholder="例如：对、个、条" />
        </n-form-item>
        <p class="form-hint">库存、售价和 BOM 均以 1 个所选单位为基准。修改单位不会自动换算已有数量或价格。</p>
        <n-form-item label="零售价">
          <n-input-number v-model:value="form.retail_price" :min="0" :precision="7" :format="fmtPrice" :parse="parseNum" style="width: 100%;" />
        </n-form-item>
        <n-form-item label="批发价">
          <n-input-number v-model:value="form.wholesale_price" :min="0" :precision="7" :format="fmtPrice" :parse="parseNum" style="width: 100%;" />
        </n-form-item>
      </n-form>
      </form>
      <template #footer>
        <n-space justify="end">
          <n-button @click="showModal = false">取消</n-button>
          <n-button type="primary" :loading="saving" @click="save">保存</n-button>
        </n-space>
      </template>
    </n-modal>

    <!-- Add Sibling Modal -->
    <n-modal v-model:show="showSiblingModal" preset="card" :style="{ width: isMobile ? '95vw' : '480px' }">
      <template #header>添加同款 · 将生成 {{ siblingBase?.style_group || siblingBase?.id }}-新后缀</template>
      <n-form label-placement="left" label-width="100">
        <n-alert type="warning" style="margin-bottom:12px;">归属款式组 <b>{{ siblingBase?.id }} {{ siblingBase?.name }}</b>，已预填并带入基准 BOM。类目与单位分别设置，改变单位不会换算用料。</n-alert>
        <n-form-item label="类目"><n-select v-model:value="siblingForm.category" :options="categoryOptions" placeholder="请选择饰品类型" /></n-form-item>
        <n-form-item label="名称"><n-input v-model:value="siblingForm.name" /></n-form-item>
        <n-form-item label="图片">
          <n-space vertical style="width:100%;">
            <n-space align="center" style="width:100%;">
              <n-input v-model:value="siblingForm.image" placeholder="上传后自动填充，也可手动输入 URL" />
              <n-button @click="openImageModal(null)">上传图片</n-button>
            </n-space>
            <n-image v-if="siblingForm.image" :src="siblingForm.image" :width="72" :height="72" object-fit="cover" style="border-radius:12px;" />
          </n-space>
        </n-form-item>
        <n-form-item label="颜色"><n-input v-model:value="siblingForm.color" /></n-form-item>
        <n-form-item label="计量单位"><n-select v-model:value="siblingForm.unit" :options="unitOptions" /></n-form-item>
        <n-form-item label="零售价"><n-input-number v-model:value="siblingForm.retail_price" :min="0" :precision="7" :format="fmtPrice" :parse="parseNum" style="width:100%;" /></n-form-item>
        <n-form-item label="批发价"><n-input-number v-model:value="siblingForm.wholesale_price" :min="0" :precision="7" :format="fmtPrice" :parse="parseNum" style="width:100%;" /></n-form-item>
      </n-form>
      <template #footer><n-space justify="end"><n-button @click="showSiblingModal = false">取消</n-button><n-button type="primary" :loading="siblingSaving" @click="saveSibling">创建同款</n-button></n-space></template>
    </n-modal>

    <ImageUploadModal
      v-model:show="showImageModal"
      kind="jewelry"
      :entity-id="currentUploadItemId"
      @uploaded="onImageUploaded"
    />
  </div>
</template>

<script setup>
import { ref, reactive, computed, onDeactivated, onUnmounted, h } from 'vue'
import { useRouter } from 'vue-router'
import { useMessage, useDialog } from 'naive-ui'
import { ChevronForward } from '@vicons/ionicons5'
import { useIsMobile } from '@/composables/useIsMobile'
import { invalidateRetainedList, useRetainedList } from '@/composables/useRetainedList'
import {
  NSpace, NButton, NSelect, NInput, NInputNumber, NForm, NFormItem,
  NModal, NDataTable, NSpin, NEmpty, NImage, NDropdown, NAlert, NTooltip,
} from 'naive-ui'
import { listJewelries, createJewelry, updateJewelry, updateJewelryStatus, deleteJewelry, copyJewelry, addJewelrySibling } from '@/api/jewelries'
import { batchGetStock } from '@/api/inventory'
import { renderImageThumb, fmtMoney, fmtPrice, parseNum } from '@/utils/ui'
import { jewelryCategoryOptions as categoryOptions, jewelryUnitOptions as unitOptions, isJewelryType, jewelryCategoryLabel } from '@/utils/jewelryOptions'
import { useAuthStore } from '@/stores/auth'
import ImageUploadModal from '../../components/ImageUploadModal.vue'

const router = useRouter()
const message = useMessage()
const dialog = useDialog()
const authStore = useAuthStore()
const { isMobile } = useIsMobile()
const canUseStructures = computed(() => authStore.hasPermission('parts'))
const modalTitle = computed(() => {
  if (editingId.value) return '编辑饰品'
  if (copySourceId.value) return '复制饰品'
  return '新增饰品'
})
const loading = ref(true)
const rows = ref([])
const filterStatus = ref(null)
const searchName = ref('')
const filterCategory = ref(undefined) // undefined=全部, '__pending__'=旧类目或未分类

const statusOptions = [
  { label: '启用', value: 'active' },
  { label: '停用', value: 'inactive' },
]

const categoryChips = [
  { label: '全部', value: undefined },
  ...categoryOptions,
  { label: '待分类', value: '__pending__' },
]

const LOW_STOCK = 10
const lowStockCount = computed(() => rows.value.filter((r) => (r.stock ?? 0) < LOW_STOCK).length)
const inactiveCount = computed(() => rows.value.filter((r) => r.status === 'inactive').length)

function selectCategory(v) { filterCategory.value = v; load() }

// 同款排序：按 style_group 聚桶；表头=id===group 的那条，缺则取组内最小 id；
// style_group 为空的为独立单条。返回排好序的「显示行」：每个表头行带 _children 数组。
const displayRows = computed(() => {
  const groups = new Map()
  const singles = []
  for (const r of rows.value) {
    if (r.style_group) {
      if (!groups.has(r.style_group)) groups.set(r.style_group, [])
      groups.get(r.style_group).push(r)
    } else {
      singles.push(r)
    }
  }
  const out = []
  for (const [gid, members] of groups) {
    members.sort((a, b) => a.id.localeCompare(b.id))
    const header = members.find((m) => m.id === gid) || members[0]
    const children = members.filter((m) => m.id !== header.id)
    out.push({ ...header, _group: gid, _children: children })
  }
  for (const s of singles) out.push({ ...s, _group: null, _children: [] })
  out.sort((a, b) => a.id.localeCompare(b.id))
  return out
})
const groupCount = computed(() => displayRows.value.filter((r) => r._children.length > 0).length)
const expandedGroups = reactive(new Set())

function toggleGroup(group) {
  if (expandedGroups.has(group)) expandedGroups.delete(group)
  else expandedGroups.add(group)
}

const tableData = computed(() => {
  const out = []
  for (const r of displayRows.value) {
    out.push(r)
    if (expandedGroups.has(r._group)) {
      r._children.forEach((child, index) => {
        out.push({ ...child, _isChild: true, _isLastChild: index === r._children.length - 1 })
      })
    }
  }
  return out
})

const tableRowProps = (row) => ({ class: { 'jw-child-row': row._isChild, 'jw-last-child': row._isLastChild } })

// Inline editing for price cells
const inlineEditing = ref({}) // key: `${row.id}_${field}`
const inlineSaving = ref({})
const inlineKey = (rowId, field) => `${rowId}_${field}`

const startInline = (row, field) => {
  inlineEditing.value[inlineKey(row.id, field)] = row[field] ?? null
}

const cancelInline = (rowId, field) => {
  delete inlineEditing.value[inlineKey(rowId, field)]
}

const saveInline = async (row, field, value) => {
  const key = inlineKey(row.id, field)
  if (inlineSaving.value[key]) return
  const oldValue = row[field] ?? null
  if (value === oldValue) { cancelInline(row.id, field); return }
  inlineSaving.value[key] = true
  try {
    await updateJewelry(row.id, { [field]: value })
    row[field] = value
    const base = rows.value.find((x) => x.id === row.id)
    if (base) base[field] = value
    message.success('已保存')
  } catch (e) {
    message.error(e.response?.data?.detail || '保存失败')
  } finally {
    delete inlineSaving.value[key]
    cancelInline(row.id, field)
  }
}

const renderInlinePrice = (row, field) => {
  const key = inlineKey(row.id, field)
  const isEditing = key in inlineEditing.value
  if (isEditing) {
    return h(NInputNumber, {
      value: inlineEditing.value[key],
      min: 0,
      precision: 7,
      format: fmtPrice,
      parse: parseNum,
      size: 'small',
      style: 'width: 120px;',
      autofocus: true,
      'onUpdate:value': (v) => { inlineEditing.value[key] = v },
      onBlur: () => { if (key in inlineEditing.value) saveInline(row, field, inlineEditing.value[key]) },
      onKeydown: (e) => {
        if (e.key === 'Enter') saveInline(row, field, inlineEditing.value[key])
        if (e.key === 'Escape') { e.preventDefault(); cancelInline(row.id, field) }
      },
    })
  }
  return h('span', {
    class: 'editable-cell',
    onClick: () => startInline(row, field),
  }, row[field] != null ? fmtMoney(row[field]) : '-')
}

const showModal = ref(false)
const editingId = ref(null)
const saving = ref(false)
const formRef = ref(null)
const form = reactive({ name: '', image: '', category: null, color: '', unit: null, retail_price: null, wholesale_price: null })

// Add-sibling modal state
const showSiblingModal = ref(false)
const siblingSaving = ref(false)
const siblingBase = ref(null)
const siblingForm = reactive({ name: '', category: null, image: '', color: '', unit: null, retail_price: null, wholesale_price: null })

// Image upload modal state
const showImageModal = ref(false)
const currentUploadItemId = ref(null)

const copySourceId = ref(null)
const copySourceName = ref('')

let loadRevision = 0
const load = async (background = false) => {
  const revision = ++loadRevision
  const category = filterCategory.value
  if (!background) loading.value = true
  try {
    const params = {}
    if (searchName.value) params.name = searchName.value
    if (filterStatus.value) params.status = filterStatus.value
    if (category && category !== '__pending__') params.category = category
    const { data: jewelries } = await listJewelries(params)
    if (revision !== loadRevision) return
    const stockMap = jewelries.length
      ? (await batchGetStock('jewelry', jewelries.map((j) => j.id))).data : {}
    if (revision !== loadRevision) return
    let mapped = jewelries.map((j) => ({ ...j, stock: stockMap[j.id] ?? 0 }))
    if (category === '__pending__') mapped = mapped.filter((j) => !isJewelryType(j.category))
    rows.value = mapped
  } finally {
    if (revision === loadRevision) loading.value = false
  }
}

let _searchTimer = null
const debouncedLoad = () => {
  clearTimeout(_searchTimer)
  _searchTimer = setTimeout(load, 300)
}

const openCreate = () => {
  editingId.value = null
  copySourceId.value = null
  Object.assign(form, { name: '', image: '', category: null, color: '', unit: null, retail_price: null, wholesale_price: null })
  showModal.value = true
}

const openEdit = (row) => {
  copySourceId.value = null
  editingId.value = row.id
  const cat = isJewelryType(row.category) ? row.category : null
  Object.assign(form, {
    name: row.name,
    image: row.image || '',
    category: cat,
    color: row.color || '',
    unit: row.unit || null,
    retail_price: row.retail_price ?? null,
    wholesale_price: row.wholesale_price ?? null,
  })
  showModal.value = true
}

const openCopy = (row) => {
  editingId.value = null
  copySourceId.value = row.id
  copySourceName.value = row.name
  const cat = isJewelryType(row.category) ? row.category : null
  Object.assign(form, {
    name: `${row.name}-副本`,
    image: row.image || '',
    category: cat,
    color: row.color || '',
    unit: row.unit || null,
    retail_price: row.retail_price ?? null,
    wholesale_price: row.wholesale_price ?? null,
  })
  showModal.value = true
}

function openAddSibling(row) {
  siblingBase.value = row
  Object.assign(siblingForm, {
    name: row.name, category: isJewelryType(row.category) ? row.category : null, image: row.image || '', color: row.color || '',
    unit: row.unit || null, retail_price: row.retail_price ?? null, wholesale_price: row.wholesale_price ?? null,
  })
  showSiblingModal.value = true
}

async function saveSibling() {
  if (!isJewelryType(siblingForm.category) || !siblingForm.unit) {
    message.warning('请分别选择饰品类型和计量单位')
    return
  }
  siblingSaving.value = true
  try {
    await addJewelrySibling(siblingBase.value.id, { ...siblingForm })
    message.success('已添加同款')
    showSiblingModal.value = false
    await load()
  } catch (e) {
    message.error(e.response?.data?.detail || '添加失败')
  } finally { siblingSaving.value = false }
}

const openImageModal = (id) => {
  currentUploadItemId.value = id
  showImageModal.value = true
}

const onImageUploaded = (url) => {
  if (showSiblingModal.value) {
    siblingForm.image = url
  } else {
    form.image = url
  }
  load()
}

const save = async () => {
  await formRef.value?.validate()
  saving.value = true
  try {
    if (editingId.value) {
      await updateJewelry(editingId.value, { ...form })
      message.success('保存成功')
      showModal.value = false
      await load()
    } else if (copySourceId.value) {
      const { data: newJewelry } = await copyJewelry(copySourceId.value, { ...form })
      message.success('复制成功')
      copySourceId.value = null
      copySourceName.value = ''
      showModal.value = false
      try {
        await router.push(`/jewelries/${newJewelry.id}`)
      } finally {
        invalidateRetainedList('JewelryList')
      }
    } else {
      await createJewelry(form)
      message.success('保存成功')
      showModal.value = false
      await load()
    }
  } finally {
    saving.value = false
  }
}

const toggleStatus = async (row) => {
  const newStatus = row.status === 'active' ? 'inactive' : 'active'
  try {
    await updateJewelryStatus(row.id, newStatus)
    const base = rows.value.find((r) => r.id === row.id)
    if (base) base.status = newStatus
  } catch (_) {
    await load()
  }
}

const doDelete = async (id) => {
  await deleteJewelry(id)
  message.success('已删除')
  await load()
}

const confirmDelete = (row) => {
  dialog.warning({
    title: '确认删除',
    content: `确认删除 ${row.name}？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => doDelete(row.id),
  })
}

const columns = [
  {
    title: '编号',
    key: 'id',
    width: 156,
    className: 'jw-id-col',
    render: (row) => {
      const childCount = row._children?.length ?? 0
      if (!childCount) {
        return h('span', { class: 'jw-sku' }, [h('span', { class: 'jw-sku-space', 'aria-hidden': 'true' }), row.id])
      }
      const expanded = expandedGroups.has(row._group)
      const action = expanded ? '收起' : '展开'
      return h('button', {
        type: 'button',
        class: 'jw-sku jw-sku-toggle',
        'aria-expanded': expanded,
        'aria-label': `${row.id} ${action} ${row.name} 的 ${childCount} 件同系列饰品`,
        title: `${action}同系列`,
        onClick: () => toggleGroup(row._group),
      }, [h(ChevronForward, { class: 'jw-chevron', 'aria-hidden': 'true' }), row.id])
    },
  },
  {
    title: '饰品',
    key: 'name',
    minWidth: 200,
    render: (row) => {
      const childCount = row._children?.length ?? 0
      const count = childCount ? `另有 ${childCount} 款` : ''
      const metadata = (isMobile.value ? [row.color, count] : [count]).filter(Boolean).join(' · ')
      return h('div', { class: 'jw-product' }, [
        renderImageThumb(row.image, row.name, row._isChild ? 32 : 40),
        h('div', { class: 'jw-product-text' }, [
          h('div', { class: 'jw-product-name' }, row.name),
          metadata ? h('div', { class: 'jw-product-meta' }, metadata) : null,
        ]),
      ])
    },
  },
  { title: '类目', key: 'category', render: (row) => jewelryCategoryLabel(row.category) },
  { title: '颜色', key: 'color' },
  { title: '计量单位', key: 'unit', width: 85 },
  { title: '零售价', key: 'retail_price', render: (r) => renderInlinePrice(r, 'retail_price') },
  { title: '批发价', key: 'wholesale_price', render: (r) => renderInlinePrice(r, 'wholesale_price') },
  {
    title: '总成本',
    key: 'total_cost',
    width: 120,
    render: (r) => {
      if (r.total_cost == null) return '-'
      const main = h('span', {}, fmtMoney(r.total_cost))
      const warn = r.has_incomplete_cost
        ? h('span', { style: 'color:#f0a020; margin-left:4px; cursor:help;' }, '⚠️')
        : null
      const breakdown = `物料 ${fmtMoney(r.material_cost ?? 0)} ＋ 手工费 ${fmtMoney(r.handcraft_cost ?? 0)}`
        + (r.has_incomplete_cost ? '（成本不完整）' : '')
      return h(NTooltip, { trigger: 'hover' }, {
        trigger: () => h('span', { style: 'cursor:help;' }, [main, warn]),
        default: () => breakdown,
      })
    },
  },
  {
    title: '当前库存',
    key: 'stock',
    render: (r) => {
      const stock = r.stock ?? 0
      if (stock < LOW_STOCK) {
        return h('span', { class: 'stock-low mono' }, [
          String(stock),
          h('span', { class: 'pill-low' }, '低'),
        ])
      }
      return h('span', { class: 'stock-ok mono' }, String(stock))
    },
  },
  {
    title: '状态',
    key: 'status',
    render: (row) =>
      h('span', {
        class: `badge ${row.status === 'active' ? 'badge-green' : 'badge-gray'}`,
        style: 'cursor: pointer;',
        onClick: () => toggleStatus(row),
      }, row.status === 'active' ? '• 启用' : '• 停用'),
  },
  {
    title: '操作',
    key: 'actions',
    width: 120,
    render: (row) => {
      if (row._isChild) {
        // Child rows: detail, edit, more (no add-sibling)
        return h(NSpace, { size: 6 }, () => [
          h('button', { class: 'icon-btn', title: '详情', onClick: () => router.push(`/jewelries/${row.id}`) }, '→'),
          h('button', { class: 'icon-btn', title: '编辑', onClick: () => openEdit(row) }, '✎'),
          h(NDropdown, {
            options: [
              { label: '复制', key: 'copy' },
              { label: '删除', key: 'delete' },
            ],
            onSelect: (key) => {
              if (key === 'copy') openCopy(row)
              if (key === 'delete') confirmDelete(row)
            },
          }, {
            default: () => h('button', { class: 'icon-btn', title: '更多' }, '⋮'),
          }),
        ])
      }
      // Header rows and single rows: detail, add-sibling, more
      return h(NSpace, { size: 6 }, () => [
        h('button', { class: 'icon-btn', title: '详情', onClick: () => router.push(`/jewelries/${row.id}`) }, '→'),
        h('button', { class: 'icon-btn', title: '添加同款', onClick: () => openAddSibling(row) }, '＋'),
        h(NDropdown, {
          options: [
            { label: '编辑', key: 'edit' },
            { label: '复制', key: 'copy' },
            { label: '删除', key: 'delete' },
          ],
          onSelect: (key) => {
            if (key === 'edit') openEdit(row)
            if (key === 'copy') openCopy(row)
            if (key === 'delete') confirmDelete(row)
          },
        }, {
          default: () => h('button', { class: 'icon-btn', title: '更多' }, '⋮'),
        }),
      ])
    },
  },
]

useRetainedList('JewelryList', load)
onDeactivated(() => {
  showModal.value = false
  showSiblingModal.value = false
  showImageModal.value = false
})
onUnmounted(() => clearTimeout(_searchTimer))
</script>

<style scoped>
/* ── Page shell ── */
.jewelries-page {
  padding: 0;
}

/* ── Header ── */
.page-top {
  padding: 24px 28px 0;
}

.page-crumbs {
  font-size: 12px;
  color: #8B9096;
  margin-bottom: 10px;
  letter-spacing: 0.1px;
}

.title-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.page-title {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.4px;
  margin: 0;
  color: #1A1D21;
  line-height: 1.2;
}

.title-count {
  font-size: 14px;
  font-weight: 500;
  color: #8B9096;
  margin-left: 10px;
}

.top-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-shrink: 0;
}

.btn-outline {
  height: 36px !important;
  border-radius: 9px !important;
  border: 1px solid #ECEDEF !important;
  background: #fff !important;
  color: #1A1D21 !important;
  font-size: 13.5px !important;
  font-weight: 500 !important;
}

.btn-ink {
  height: 36px !important;
  border-radius: 9px !important;
  background: #1A1D21 !important;
  border-color: #1A1D21 !important;
  color: #fff !important;
  font-size: 13.5px !important;
  font-weight: 500 !important;
}

/* ── Stat strip ── */
.stat-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0;
  border: 1px solid #ECEDEF;
  border-radius: 10px;
  margin: 20px 28px 0;
  background: #fff;
  overflow: hidden;
}

.stat-card {
  padding: 14px 20px;
  border-right: 1px solid #ECEDEF;
}

.stat-card:last-child {
  border-right: 0;
}

.stat-label {
  font-size: 10.5px;
  letter-spacing: 0.7px;
  text-transform: uppercase;
  color: #8B9096;
  font-weight: 600;
}

.stat-value {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.5px;
  margin-top: 5px;
  line-height: 1;
  color: #1A1D21;
}

.stat-danger {
  color: #E5484D;
}

/* ── Filter row ── */
.filter-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 18px 28px 14px;
  flex-wrap: wrap;
}

.chip-group {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
}

.chip {
  height: 32px;
  border-radius: 16px;
  border: 1px solid #ECEDEF;
  background: #fff;
  padding: 0 14px;
  font-size: 13px;
  color: #4b5158;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
  white-space: nowrap;
}

.chip:hover {
  border-color: #c8cdd4;
}

.chip-active {
  background: #1A1D21;
  border-color: #1A1D21;
  color: #fff;
  font-weight: 500;
}

.search-wrap {
  margin-left: auto;
}

.form-hint {
  margin: -4px 0 16px;
  color: #8B9096;
  font-size: 12px;
  line-height: 1.6;
}

/* ── Table wrap ── */
.table-wrap {
  margin: 0 28px 28px;
  border: 1px solid #ECEDEF;
  border-radius: 10px;
  overflow: hidden;
}

.table-wrap:has(+ .group-hint) {
  margin-bottom: 0;
}

.group-hint {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 8px 28px 28px;
  color: #66707B;
  font-size: 12px;
}

.group-hint-icon {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
}

/* ── Table cell styles ── */
.mono {
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.stock-ok {
  font-weight: 600;
  color: #1A1D21;
}

.stock-low {
  font-weight: 700;
  color: #E5484D;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.pill-low {
  font-size: 10px;
  background: #fdecec;
  color: #E5484D;
  border-radius: 5px;
  padding: 1px 6px;
  font-weight: 600;
}

/* ── Style group styles ── */
.table-wrap :deep(th.jw-id-col) {
  padding-left: 42px;
}

.table-wrap :deep(td.jw-id-col) {
  position: relative;
  padding: 6px 8px 6px 10px;
}

.table-wrap :deep(.jw-sku) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  color: #4F5B69;
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.table-wrap :deep(.jw-sku-toggle) {
  width: 100%;
  min-height: 44px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.table-wrap :deep(.jw-sku-toggle:hover),
.table-wrap :deep(.jw-sku-toggle:focus-visible) {
  background: #F0F2F4;
  color: #1A1D21;
}

.table-wrap :deep(.jw-sku-toggle:focus-visible) {
  outline: 2px solid #1E7A5A;
  outline-offset: 2px;
}

.table-wrap :deep(.jw-chevron),
.table-wrap :deep(.jw-sku-space) {
  flex: 0 0 16px;
  width: 16px;
}

.table-wrap :deep(.jw-chevron) {
  height: 16px;
  color: #77818D;
}

.table-wrap :deep(.jw-sku-toggle[aria-expanded="true"] .jw-chevron) {
  transform: rotate(90deg);
  color: #1A1D21;
}

.table-wrap :deep(.jw-product) {
  display: flex;
  align-items: center;
  gap: 11px;
}

.table-wrap :deep(.jw-product-text) {
  min-width: 0;
  overflow-wrap: anywhere;
}

.table-wrap :deep(.jw-product-name) {
  font-weight: 580;
}

.table-wrap :deep(.jw-product-meta) {
  margin-top: 2px;
  color: #66707B;
  font-size: 11px;
}

.table-wrap :deep(.jw-child-row) {
  --n-merged-td-color: #FAFBFC;
  --n-merged-td-color-hover: #F4F6F8;
}

.table-wrap :deep(.jw-child-row .jw-id-col::before),
.table-wrap :deep(.jw-child-row .jw-id-col::after) {
  position: absolute;
  left: 26px;
  content: '';
  pointer-events: none;
}

.table-wrap :deep(.jw-child-row .jw-id-col::before) {
  top: 0;
  bottom: -1px;
  border-left: 1px solid #CBD2D8;
}

.table-wrap :deep(.jw-child-row .jw-id-col::after) {
  top: 50%;
  width: 10px;
  border-top: 1px solid #CBD2D8;
}

.table-wrap :deep(.jw-last-child .jw-id-col::before) {
  bottom: 50%;
}

.table-wrap :deep(.jw-child-row .jw-product) {
  padding-left: 10px;
}

.table-wrap :deep(.jw-child-row .jw-product-name) {
  font-weight: 450;
}

@media (max-width: 768px) {
  .page-top {
    padding: 36px 0 0;
  }

  .filter-row {
    padding-inline: 0;
  }

  .search-wrap {
    width: 100%;
    margin-left: 0;
  }

  .stat-strip,
  .table-wrap,
  .group-hint {
    margin-inline: 0;
  }
}

</style>
