<template>
  <div class="fulfillment-page order-workspace">
    <OrderWorkspaceHeader :order-id="String(route.params.id)" :customer-name="data?.customer_name" :status="order?.status" :created-at="order?.created_at" active="production"><n-button :loading="loading" :disabled="saving || !!creatingLine || !!batchCreating.length" @click="load">刷新并核对</n-button></OrderWorkspaceHeader>
    <n-spin :show="loading">
      <n-alert v-if="loadError" type="error">{{ loadError }}，请刷新后重试。</n-alert>
      <template v-if="data && !loadError">
        <header class="production-heading">
          <h2>生产追踪</h2>
          <div class="wf-actions">
            <n-button size="small" @click="openWorkspace('records')">辅助记录</n-button>
            <n-button size="small" @click="openWorkspace('materials')">配件备料</n-button>
            <n-button size="small" type="primary" @click="openWorkspace('arrange')">{{ data.editable ? '＋ 安排生产' : '本单生产需求' }}</n-button>
          </div>
        </header>
        <OrderProductionTracking :id="trackingId" :key="data.order_id" v-model:type="trackingType" :order-id="data.order_id" :sources="data.sources" :can-edit="canAdjust" @source="openSource" @edit="edit" />
      </template>
    </n-spin>
    <n-modal v-if="data" v-model:show="showWorkspace" preset="card" :title="workspaceTitles[workspacePanel]" class="order-workspace" style="width:min(1060px,calc(100vw - 24px))">
      <template v-if="workspacePanel === 'arrange'">
        <n-alert v-if="data.editable" type="info" :bordered="false" class="wf-notice">
          确认关联手工或电镀后，订单自动进入「生产中」，无需手动开始。生产安排不是预留库存、实物归属或客户出货；订单须全部明细足量出货后才完成。现有成品库存可以独立出货，无需补建生产关联。
        </n-alert>
        <n-alert v-else type="info" :bordered="false" class="wf-notice">本订单只读，可查看生产需求与已有记录。</n-alert>
        <div v-if="data.editable" class="wf-actions arrange-actions">
          <n-button size="small" type="primary" secondary :disabled="loading || saving || !canPlanHandcraft" @click="openLinker">关联已有手工单</n-button>
          <n-button size="small" type="primary" secondary :disabled="loading || saving" @click="openPlatingPicker">关联已有电镀单</n-button>
        </div>
        <OrderSection title="本单生产需求" :count="`${data.lines.length} 项`">
          <template #summary><n-tag v-if="reviewCount" size="small" type="warning" :bordered="false">{{ reviewCount }} 项旧记录待核对</n-tag></template>
          <template v-if="canPlanHandcraft" #header-extra><span>已选 {{ creatingIds.length }} 项</span><n-button size="small" :disabled="loading || saving || !creatingIds.length" @click="creatingIds = []">清空</n-button><n-button size="small" type="primary" secondary :disabled="loading || saving || !creatingIds.length" @click="openBatchCreation">批量安排制作</n-button></template>
          <p class="wf-section-description">生产计划与已预留、已出货分别核算；同款重复行保留独立身份。</p>
          <div class="wf-table-wrap"><n-table :bordered="false" class="wf-table"><thead><tr><th v-if="canPlanHandcraft"><n-checkbox :checked="allCreationSelected" :indeterminate="creatingIds.length > 0 && !allCreationSelected" :disabled="loading || saving || !creatableLines.length" aria-label="全选可制作明细" @update:checked="toggleCreationAll" /></th><th>产品 / 客户货号</th><th>订购</th><th>生产安排</th><th>操作</th></tr></thead><tbody>
            <tr v-for="line in data.lines" :key="line.id">
              <td v-if="canPlanHandcraft"><n-checkbox :checked="creatingIds.includes(line.id)" :disabled="loading || saving || !canCreate(line)" :aria-label="`选择制作明细 ${line.id}`" @update:checked="toggleCreation(line.id, $event)" /></td>
              <td><ProductCell :line="line" /></td><td>{{ line.quantity }} {{ line.unit }}</td>
              <td class="wf-green"><strong>{{ line.allocated }}</strong><small class="wf-subtext">计划数量，不代表实收</small></td>
              <td>
                <n-button v-if="canCreate(line)" text type="primary" :disabled="loading || saving" @click="creatingLine = line">＋ 安排制作</n-button>
                <span v-else :class="line.legacy_claim ? 'wf-amber' : 'wf-muted'">{{ line.legacy_claim ? '先核对旧归属' : !data.editable ? '只读' : Number(line.allocated) >= line.quantity ? '已足额安排' : '需手工权限' }}</span>
                <div v-if="line.legacy_claim || line.legacy_batches?.length" class="wf-subtext">
                  <n-button text size="small" type="primary" :disabled="loading || saving" @click="legacyReviewLine = line">查看旧记录</n-button>
                  <span v-if="!line.legacy_claim"> · 旧批次仅作参考</span>
                </div>
              </td>
            </tr>
          </tbody></n-table></div>
        </OrderSection>
      </template>
      <OrderMaterials v-else-if="workspacePanel === 'materials'" :key="data.order_id" :order-id="data.order_id" :lines="data.lines" :materials="data.materials || []" :editable="data.editable" hide-history accent-actions />
      <template v-else>
        <OrderDedicatedMaterials :key="data.order_id" :order-id="data.order_id" :editable="data.editable" />
        <OrderSampleSources :key="`samples-${data.order_id}`" :order-id="data.order_id" :editable="data.editable" :source-types="sampleSourceTypes" />
        <OrderProductionHistory ref="productionHistory" :key="data.order_id" :order-id="data.order_id" show-empty>
          <div v-if="legacyLines.length" class="legacy-review-list">
            <div v-for="line in legacyLines" :key="line.id" class="wf-actions">
              <span>{{ line.product_name }} · 明细 #{{ line.id }}</span>
              <n-tag size="small" :bordered="false" :type="line.legacy_claim ? 'warning' : 'default'">{{ line.legacy_claim ? '旧归属待核对' : '旧批次仅作参考' }}</n-tag>
              <n-button text size="small" type="primary" :disabled="loading || saving" @click="legacyReviewLine = line">查看旧记录</n-button>
            </div>
          </div>
        </OrderProductionHistory>
      </template>
    </n-modal>
    <n-modal v-model:show="showEditor" preset="card" class="order-workspace" :title="linking ? '关联已有手工单' : platingPicker ? '关联已有电镀单' : '调整本单生产数量'" :mask-closable="!saving" :closable="!saving" :close-on-esc="!saving" :style="{ width: `min(${linking ? 940 : 700}px, calc(100vw - 24px))` }">
      <template v-if="linking">
        <n-alert type="info" :bordered="false">可跨多张手工单勾选多个产出，在下方统一填写「分配后本单份额」。整批一起保存或一起失败，其他客户和未选产出不变；生产计划不增加实物库存。</n-alert>
        <div class="link-toolbar">
          <strong>已有手工单 <small>{{ linkGroups.length }} 单 · 单号倒序</small></strong>
          <div class="link-filters">
            <n-select v-model:value="linkSupplier" :options="linkSupplierOptions" filterable clearable :disabled="saving" placeholder="全部手工商家" :input-props="{ 'aria-label': '筛选手工商家' }" />
            <n-input v-model:value="linkSearch" clearable :disabled="saving" placeholder="搜索单号、商家或商品" :input-props="{ 'aria-label': '搜索已有手工单' }" />
          </div>
        </div>
        <div class="wf-actions batch-selection"><n-checkbox :checked="allLinkSelected" :indeterminate="someLinkSelected && !allLinkSelected" :disabled="saving || !selectableLinkSources.length" @update:checked="toggleAllLinkOutputs">全选当前可分配产出</n-checkbox><strong>已选 {{ linkSelectedSources.length }} 个产出 / {{ selectedOrderCount }} 张手工单</strong><n-button text :disabled="saving" @click="clearLinkOutputs">清空</n-button></div>
        <n-empty v-if="!linkSources.length" description="暂无匹配本单商品的可关联手工单，可先安排制作" class="link-empty" />
        <n-empty v-else-if="!linkGroups.length" description="没有找到匹配的手工单，请更换商家或关键词" class="link-empty" />
        <div v-else class="link-list" aria-label="已有手工单列表">
          <section v-for="group in linkGroups" :key="group.id" class="link-order">
            <header class="link-order-heading"><n-checkbox :checked="groupSelected(group)" :indeterminate="groupPartial(group)" :disabled="saving || !group.sources.some(s => !linkBlockedReason(s))" :aria-label="`选择 ${group.id} 可分配产出`" @update:checked="toggleLinkGroup(group, $event)" /><strong>{{ group.id }}</strong><span>{{ group.supplier || '未填写商家' }}</span></header>
            <div v-for="source in group.sources" :key="source.source_item_id" class="link-output" :class="{ 'is-selected': !!linkDrafts[source.source_item_id] }">
              <div class="link-output-info">
                <ProductCell :line="{ ...source, id: source.source_item_id }" />
                <div class="link-output-stats"><n-tag size="small" :bordered="false">{{ source.status === 'pending' ? '待发出' : '加工中' }}</n-tag><span>计划 <b>{{ source.planned }}</b> {{ source.unit }}</span><span>未分配 <b>{{ source.public_unallocated ?? '待核对' }}</b> {{ source.unit }}</span><span>本单已分配 <b>{{ ownQuantity(source, data.order_id) }}</b> {{ source.unit }}</span></div>
                <small v-if="linkBlockedReason(source)" class="warning">{{ linkBlockedReason(source) }}</small>
              </div>
              <n-checkbox :checked="!!linkDrafts[source.source_item_id]" :disabled="!!linkBlockedReason(source) || saving || loading" :aria-label="`${source.production_order_id} 明细 ${source.source_item_id} 分配给本单`" @update:checked="selectLinkOutput(source.source_item_id)">选择产出 #{{ source.source_item_id }}</n-checkbox>
            </div>
          </section>
        </div>
      </template>
      <template v-if="platingPicker">
        <n-alert type="info" :bordered="false">按收回配件编号精确匹配本单商品和一级 BOM；只有未指定收回配件时，才用发出配件编号。不同编号不能互用。</n-alert>
        <div class="link-toolbar">
          <strong>已有电镀单</strong>
          <n-input v-model:value="platingSearch" clearable :disabled="saving" placeholder="搜索单号、商家或配件编号" :input-props="{ 'aria-label': '搜索已有电镀单' }" />
        </div>
        <n-empty v-if="!platingCandidates.length" description="暂无符合条件的电镀产出" class="link-empty" />
        <div v-else class="link-list" aria-label="已有电镀单列表">
          <div v-for="source in platingCandidates" :key="source.source_item_id" class="link-output" :class="{ 'is-selected': selected?.source_item_id === source.source_item_id }">
            <div class="link-output-info">
              <n-button text type="primary" @click="openSource(source)">{{ source.production_order_id }}</n-button> · {{ source.supplier_name || '未填写商家' }}
              <ProductCell :line="{ ...source, id: source.source_item_id }" />
              <small class="wf-subtext">发出 {{ source.input_part_id || '—' }} · 目标 {{ source.product_id || '—' }}</small>
              <div class="link-output-stats"><span>未分配 <b>{{ source.public_unallocated ?? '待核对' }}</b> {{ source.unit }}</span><span>本单计划 <b>{{ ownQuantity(source, data.order_id) }}</b> {{ source.unit }}</span></div>
              <small v-if="platingBlockedReason(source)" class="warning">{{ platingBlockedReason(source) }}</small>
            </div>
            <n-button size="small" :disabled="saving || loading || !!platingBlockedReason(source)" :aria-pressed="selected?.source_item_id === source.source_item_id" @click="selectSource(source)">{{ ownQuantity(source, data.order_id) ? '调整本单分配' : '分配给本单' }}</n-button>
          </div>
        </div>
      </template>
      <div v-for="entry in editorEntries" :key="`${entry.source.source_type}:${entry.source.source_item_id}`" class="allocation-editor" aria-label="本单分配数量">
        <h3 v-if="linking">{{ entry.source.production_order_id }} · 产出 #{{ entry.source.source_item_id }}</h3>
        <n-alert type="info" :bordered="false">仅保存 {{ data.order_id }} 的份额，不改其他客户。填 0 取消安排，不退料、不回库、不影响实收。</n-alert>
        <p>{{ entry.source.production_order_id }} · {{ entry.source.product_name }} · 产出明细 #{{ entry.source.source_item_id }} · 整批计划 {{ entry.source.planned }} {{ entry.source.unit }} · 本单已有 {{ ownQuantity(entry.source, data.order_id) }} · 可供本单总量 {{ Number(entry.source.planned) - Number(entry.source.allocated) + ownQuantity(entry.source, data.order_id) }}</p>
        <div v-for="line in matchingLines(demandLines, entry.source)" :key="line.id" class="editor-line">
          <label :for="`allocation-${entry.source.source_type}-${entry.source.source_item_id}-${line.id}`">{{ line.material_part_id ? '配件备料 · ' + line.parent_product_name : '商品制作 · ' + line.product_name }} · {{ line.customer_code || '未填货号' }} · 明细 #{{ line.order_item_id || line.id }}<br><small>需求 {{ line.quantity }} · 旧关联 {{ line.legacy_claim ? '待核对' : '无' }}</small><br v-if="line.demand_changed"><small v-if="line.demand_changed" class="warning">BOM／订购量已变化，确认将采用当前需求；填 0 可取消原份额。</small></label>
          <n-input-number v-model:value="entry.quantities[line.id]" :input-props="{ id: `allocation-${entry.source.source_type}-${entry.source.source_item_id}-${line.id}`, 'aria-label': `产出 ${entry.source.source_item_id} 明细 ${line.id} 分配后数量` }" :min="0" :max="9999999999" :precision="line.material_part_id && entry.source.source_type === 'plating' ? 4 : 0" :disabled="saving || line.legacy_claim" style="max-width: 170px;" />
        </div>
      </div>
      <p v-if="linking && !linkSelectedSources.length" class="link-hint">请勾选上方多个产出，筛选不会清除其他手工单下已选内容。</p>
      <p v-if="platingPicker && selected && !saveError" class="link-hint">仅下列编号匹配的本单明细可安排此产出。</p>
      <div v-if="linking && linkSelectedSources.length" class="wf-table-wrap"><h3>统一核对（包含未选产出的已有份额）</h3><n-table :bordered="false"><thead><tr><th>产出 / 订单明细</th><th>分配后合计</th><th>上限</th></tr></thead><tbody><tr v-for="row in batchReview.sources" :key="`s-${row.source.source_item_id}`"><td>{{ row.source.production_order_id }} / #{{ row.source.source_item_id }}</td><td :class="{ warning: row.invalid }">{{ row.total }}</td><td>{{ row.limit }} {{ row.source.unit }}</td></tr><tr v-for="row in batchReview.lines" :key="`l-${row.line.id}`"><td>{{ row.line.customer_code || row.line.product_name }} · 明细 {{ row.line.id }}</td><td :class="{ warning: row.invalid }">{{ row.total }}</td><td>{{ row.limit }} {{ row.line.unit }}</td></tr></tbody></n-table></div>
      <p v-if="saveError" role="alert" class="warning">{{ saveError }}</p>
      <n-space justify="end"><n-button :disabled="saving" @click="showEditor = false">返回</n-button><n-button type="primary" :disabled="(linking ? !linkSelectedSources.length : !selected) || loading || !data?.editable" :loading="saving" @click="save">{{ linking ? '确认统一分配' : '保存本单安排' }}</n-button></n-space>
    </n-modal>
    <OrderLegacyProductionReview v-if="legacyReviewLine" :order-id="data.order_id" :line="legacyReviewLine" @close="legacyReviewLine = null" @history="showLegacyHistory" />
    <OrderHandcraftDialog v-if="creatingLine" :order-id="data.order_id" :line="creatingLine" @close="creatingLine = null" @saved="created" />
    <OrderHandcraftBatchDialog v-if="batchCreating.length" :order-id="data.order_id" :lines="batchCreating" @close="batchCreating = []" @saved="batchCreated" />
  </div>
</template>

<script setup>
import { computed, nextTick, provide, ref, watch } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { NAlert, NButton, NCheckbox, NEmpty, NInput, NInputNumber, NModal, NSelect, NSpace, NSpin, NTable, NTag, useMessage } from 'naive-ui'
import OrderWorkspaceHeader from '@/components/fulfillment/OrderWorkspaceHeader.vue'
import OrderSection from '@/components/fulfillment/OrderSection.vue'
import { getOrder } from '@/api/orders'
import ProductCell from '@/components/fulfillment/ProductCell.vue'
import OrderHandcraftDialog from '@/components/fulfillment/OrderHandcraftDialog.vue'
import OrderHandcraftBatchDialog from '@/components/fulfillment/OrderHandcraftBatchDialog.vue'
import OrderMaterials from '@/components/fulfillment/OrderMaterials.vue'
import OrderProductionTracking from '@/components/fulfillment/OrderProductionTracking.vue'
import OrderProductionHistory from '@/components/fulfillment/OrderProductionHistory.vue'
import OrderLegacyProductionReview from '@/components/fulfillment/OrderLegacyProductionReview.vue'
import OrderDedicatedMaterials from '@/components/fulfillment/OrderDedicatedMaterials.vue'
import OrderSampleSources from '@/components/fulfillment/OrderSampleSources.vue'
import { useAuthStore } from '@/stores/auth'
import { getOrderProduction, replaceOrderProduction, replaceOrderProductionBatch } from '@/api/productionAllocation'
import { matchingLines, ownQuantity, allocationPayload, allocationBatchPayload, allocationBatchReview, handcraftLinkSources, sourceQuantities, productionDemandLines, platingTargetMismatch } from '@/utils/productionAllocation'

const route = useRoute(), router = useRouter(), message = useMessage()
const auth = useAuthStore(), creatingLine = ref(null)
const legacyReviewLine = ref(null), productionHistory = ref(null)
const workspaceTitles = { arrange: '安排生产', materials: '配件备料', records: '辅助记录' }
const workspacePanel = ref('arrange'), showWorkspace = ref(false)
const trackingType = ref('all')
const trackingId = computed(() => trackingType.value === 'all' ? 'production-tracking' : `${trackingType.value}-production`)
const sectionTitles = ['本单生产需求', '配件备料', '本单专用用料', '打样来源', '已有批次与生产关联记录']
const collapsedSections = ref({})
try {
  const stored = JSON.parse(localStorage.getItem('allen:order-production-sections:v1') || '{}')
  for (const title of sectionTitles) collapsedSections.value[title] = stored?.[title] === true
  // Keep the merged module visible if either of its previous sections was open.
  if (typeof stored?.['配件备料'] !== 'boolean') collapsedSections.value['配件备料'] = stored?.['配件备料需求'] === true && stored?.['配件备料与 BOM'] === true
} catch (_) { /* Storage is optional. */ }
function setSectionCollapsed(title, value) {
  collapsedSections.value = { ...collapsedSections.value, [title]: value }
  try { localStorage.setItem('allen:order-production-sections:v1', JSON.stringify(collapsedSections.value)) } catch (_) { /* Still usable without browser storage. */ }
}
provide('order-production-sections', { collapsed: collapsedSections, setCollapsed: setSectionCollapsed })
function openWorkspace(panel) {
  workspacePanel.value = panel
  showWorkspace.value = true
  if (panel === 'arrange') setSectionCollapsed('本单生产需求', false)
  if (panel === 'materials') setSectionCollapsed('配件备料', false)
}
async function showLegacyHistory() {
  legacyReviewLine.value = null
  openWorkspace('records')
  await nextTick()
  await productionHistory.value?.openHistory()
}
const sampleSourceTypes = computed(() => ['handcraft', 'plating'].filter(type => auth.hasPermission(type)))
const data = ref(null), order = ref(null), loading = ref(false), loadError = ref(''), saving = ref(false)
const selected = ref(null), quantities = ref({}), showEditor = ref(false), saveError = ref('')
const linking = ref(false), linkSearch = ref(''), linkSupplier = ref(null)
const platingPicker = ref(false), platingSearch = ref('')
const creatingIds = ref([]), batchCreating = ref([]), linkDrafts = ref({})
const canPlanHandcraft = computed(() => data.value?.editable && auth.hasPermission('handcraft'))
const canCreate = line => canPlanHandcraft.value && !line.legacy_claim && Number(line.allocated) < Number(line.quantity)
const creatableLines = computed(() => (data.value?.lines || []).filter(canCreate))
const allCreationSelected = computed(() => !!creatableLines.value.length && creatableLines.value.every(l => creatingIds.value.includes(l.id)))
const legacyLines = computed(() => (data.value?.lines || []).filter(line => line.legacy_claim || line.legacy_batches?.length))
const reviewCount = computed(() => legacyLines.value.length)
function toggleCreation(id, checked) { if (saving.value || loading.value || !creatableLines.value.some(l => l.id === id)) return; creatingIds.value = checked ? [...new Set([...creatingIds.value, id])] : creatingIds.value.filter(i => i !== id) }
function toggleCreationAll(checked) { if (!saving.value && !loading.value) creatingIds.value = checked ? creatableLines.value.map(l => l.id) : [] }
function openBatchCreation() {
  if (saving.value || loading.value || loadError.value) return
  const lines = creatableLines.value.filter(l => creatingIds.value.includes(l.id))
  if (lines.length && lines.length <= 100) batchCreating.value = lines
  else if (lines.length > 100) message.warning('每批最多选择 100 条明细')
}
async function batchCreated(result) {
  batchCreating.value = []; creatingIds.value = []
  message.success(`${result.appended ? '已追加' : '已新建'} ${result.production_order_id}，整批 ${result.rows.length} 个独立产出；未扣库或出货`)
  await load()
}
const linkSelectedSources = computed(() => Object.values(linkDrafts.value).map(draft => draft.source))
const selectedOrderCount = computed(() => new Set(linkSelectedSources.value.map(s => s.production_order_id)).size)
const linkQuantities = computed(() => Object.fromEntries(Object.entries(linkDrafts.value).map(([id, draft]) => [id, draft.quantities])))
const editorEntries = computed(() => linking.value ? Object.values(linkDrafts.value) : selected.value ? [{ source: selected.value, quantities: quantities.value }] : [])
const batchReview = computed(() => allocationBatchReview(demandLines.value, linkSelectedSources.value, linkQuantities.value, data.value?.order_id))
const demandLines = computed(() => productionDemandLines(data.value))
const activeSource = source => !source.archived && ['pending', 'processing'].includes(source.status)
const canAdjust = source => data.value?.editable && !loading.value && !saving.value && activeSource(source) && !source.legacy_claim &&
  ownQuantity(source, data.value.order_id) > 0 && matchingLines(demandLines.value, source).length > 0
const platingCandidates = computed(() => {
  if (!platingPicker.value) return []
  const keyword = platingSearch.value.trim().toLowerCase()
  return (data.value?.sources || []).filter(source => source.source_type === 'plating' && activeSource(source) &&
    matchesSearch(source, keyword)).sort((a, b) => b.production_order_id.localeCompare(a.production_order_id, 'en', { numeric: true }))
})
const linkSources = computed(() => handcraftLinkSources(data.value?.sources || [])
  .filter(source => matchingLines(demandLines.value, source).length > 0))
const linkSupplierOptions = computed(() => [...new Set(linkSources.value.map(source => source.supplier_name || ''))]
  .sort((a, b) => a.localeCompare(b, 'zh-CN'))
  .map(value => ({ value, label: value || '未填写商家' })))
const linkGroups = computed(() => {
  const groups = new Map(), keyword = linkSearch.value.trim().toLowerCase()
  for (const source of linkSources.value) {
    if (linkSupplier.value !== null && (source.supplier_name || '') !== linkSupplier.value) continue
    if (!matchesSearch(source, keyword)) continue
    if (!groups.has(source.production_order_id)) groups.set(source.production_order_id, { id: source.production_order_id, supplier: source.supplier_name, sources: [] })
    groups.get(source.production_order_id).sources.push(source)
  }
  return [...groups.values()].sort((a, b) => String(b.id).localeCompare(String(a.id), 'en', { numeric: true }))
})
function matchesSearch(source, keyword) {
  return !keyword || [source.production_order_id, source.supplier_name, source.product_id, source.product_name, source.input_part_id]
    .some(value => String(value || '').toLowerCase().includes(keyword))
}
const selectableLinkSources = computed(() => linkGroups.value.flatMap(g => g.sources).filter(s => !linkBlockedReason(s)))
const allLinkSelected = computed(() => !!selectableLinkSources.value.length && selectableLinkSources.value.every(s => !!linkDrafts.value[s.source_item_id]))
const someLinkSelected = computed(() => selectableLinkSources.value.some(s => !!linkDrafts.value[s.source_item_id]))
function groupSelected(group) { const rows = group.sources.filter(s => !linkBlockedReason(s)); return !!rows.length && rows.every(s => !!linkDrafts.value[s.source_item_id]) }
function groupPartial(group) { return !groupSelected(group) && group.sources.some(s => !!linkDrafts.value[s.source_item_id]) }
function toggleLinkGroup(group, checked) { for (const s of group.sources) if (!linkBlockedReason(s) && !!linkDrafts.value[s.source_item_id] !== checked) selectLinkOutput(s.source_item_id) }
function toggleAllLinkOutputs(checked) { toggleLinkGroup({ sources: selectableLinkSources.value }, checked) }
function clearLinkOutputs() { if (!saving.value) linkDrafts.value = {} }
function linkBlockedReason(source) {
  if (!data.value?.editable) return '订单只读，无法分配'
  if (source.legacy_claim) return '旧归属待核对，暂不可分配'
  if (source.unit_mismatch) return '单位不一致，不自动换算'
  if (!matchingLines(demandLines.value, source).some(line => !line.legacy_claim)) return '无可分配的本单明细，请先核对商品及旧归属'
  return ''
}
function platingBlockedReason(source) {
  return platingTargetMismatch(demandLines.value, source) || linkBlockedReason(source)
}
let requestId = 0
async function load() {
  const id = ++requestId
  loading.value = true
  loadError.value = ''
  try {
    const [response, info] = await Promise.all([getOrderProduction(route.params.id), getOrder(route.params.id)])
    if (id === requestId) {
      data.value = response.data; order.value = info.data
      creatingIds.value = creatingIds.value.filter(lineId => creatableLines.value.some(line => line.id === lineId))
    }
  } catch (error) {
    if (id === requestId) loadError.value = error.response?.data?.detail || '加载失败'
  } finally { if (id === requestId) loading.value = false }
}
let handledProductionLink = ''
watch(() => route.params.id, () => {
  showEditor.value = false; showWorkspace.value = false; trackingType.value = 'all'; handledProductionLink = ''
  creatingLine.value = null; batchCreating.value = []; creatingIds.value = []; linkDrafts.value = {}; legacyReviewLine.value = null
  data.value = null; order.value = null; load()
}, { immediate: true })
async function scrollToProductionSection() {
  const hash = route.hash, orderId = route.params.id
  if (!['#handcraft-production', '#plating-production'].includes(hash)) { handledProductionLink = ''; return }
  if (loading.value || loadError.value || data.value?.order_id !== String(orderId) || handledProductionLink === hash) return
  trackingType.value = hash === '#handcraft-production' ? 'handcraft' : 'plating'
  await nextTick()
  if (route.hash !== hash || route.params.id !== orderId || loading.value || loadError.value || data.value?.order_id !== String(orderId) || handledProductionLink === hash) return
  handledProductionLink = hash
  const section = document.getElementById(hash.slice(1))
  section?.scrollIntoView({ block: 'start', behavior: 'auto' })
  section?.focus({ preventScroll: true })
}
watch([() => route.hash, () => data.value, () => loading.value], scrollToProductionSection, { flush: 'post' })
async function created(result) {
  creatingLine.value = null
  message.success(`${result.appended ? '已追加' : '已新建'} ${result.production_order_id}，本行安排 ${result.allocated_quantity}；未扣库或出货`)
  await load()
}
function edit(source) {
  if (!canAdjust(source)) return
  linking.value = false
  platingPicker.value = false
  selectSource(source)
  showEditor.value = true
}
function selectSource(source) {
  if (platingPicker.value && (!platingCandidates.value.includes(source) || platingBlockedReason(source))) return
  selected.value = source
  quantities.value = sourceQuantities(demandLines.value, source)
  saveError.value = ''
}
function openLinker() {
  if (saving.value || loading.value || loadError.value || !canPlanHandcraft.value) return
  linking.value = true
  platingPicker.value = false
  linkDrafts.value = {}
  linkSearch.value = ''
  linkSupplier.value = null
  selected.value = null
  quantities.value = {}
  saveError.value = ''
  showEditor.value = true
}
function openPlatingPicker() {
  if (saving.value || loading.value || loadError.value || !data.value?.editable) return
  linking.value = false
  platingPicker.value = true
  platingSearch.value = ''
  selected.value = null
  quantities.value = {}
  saveError.value = ''
  showEditor.value = true
}
function selectLinkOutput(id) {
  if (!linking.value || saving.value || loading.value || loadError.value) return
  const source = linkSources.value.find(row => row.source_item_id === id)
  if (source && !linkBlockedReason(source)) {
    if (linkDrafts.value[id]) delete linkDrafts.value[id]
    else linkDrafts.value[id] = { source, quantities: sourceQuantities(demandLines.value, source) }
    saveError.value = ''
  }
}
function openSource(source) {
  router.push({ path: `/${source.source_type}/${source.production_order_id}`, query: { from_order: data.value.order_id } })
}
async function save() {
  if (saving.value || loading.value || loadError.value || !data.value?.editable || (linking.value ? !linkSelectedSources.value.length : !selected.value)) return
  if (linking.value && linkSelectedSources.value.some(s => !linkSources.value.includes(s) || linkBlockedReason(s))) return
  if (platingPicker.value && (!activeSource(selected.value) || platingBlockedReason(selected.value))) return
  saving.value = true
  saveError.value = ''
  try {
    if (linking.value) {
      const sources = allocationBatchPayload(demandLines.value, linkSelectedSources.value, linkQuantities.value, data.value.order_id)
      await replaceOrderProductionBatch(data.value.order_id, sources)
    } else {
      const payload = allocationPayload(demandLines.value, selected.value, quantities.value)
      await replaceOrderProduction(data.value.order_id, payload)
    }
    showEditor.value = false
    message.success(linking.value || selected.value.source_type === 'handcraft' ? '本单份额已同步至手工单客户分拣，库存及实收未改变' : '本单生产安排已更新，库存及实收未改变')
    await load()
  } catch (error) { saveError.value = error.response?.data?.detail || error.message || '保存失败' }
  finally { saving.value = false }
}
onBeforeRouteLeave(() => !saving.value)
onBeforeRouteUpdate(() => !saving.value)
</script>

<style scoped>
small { color: #777; }
.production-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin-bottom: 16px; }
.production-heading h2 { margin: 0; font-size: 20px; }
.arrange-actions { margin-bottom: 16px; }
.legacy-review-list { display: grid; gap: 6px; margin-bottom: 12px; }
.batch-selection { margin:12px 0 18px; }
.warning { color: #a46613; }
.editor-line { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin: 16px 0; }
.link-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin: 18px 0 12px; }
.link-toolbar > strong { flex-shrink: 0; }
.link-filters { display: grid; grid-template-columns: minmax(0, 200px) minmax(0, 320px); gap: 10px; flex: 1; max-width: 530px; min-width: 0; }
.link-list { max-height: 340px; overflow-y: auto; border: 1px solid #e7ece9; border-radius: 8px; }
.link-order + .link-order { border-top: 1px solid #e7ece9; }
.link-order-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; padding: 10px 14px; background: #f6f8f7; }
.link-order-heading span { color: #727d77; font-size: 12px; }
.link-output { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px; }
.link-output + .link-output { border-top: 1px solid #edf1ee; }
.link-output.is-selected { background: #eff8f3; box-shadow: inset 3px 0 #367b52; }
.link-output-info { min-width: 0; overflow-wrap: anywhere; }
.link-output > .n-checkbox { flex-shrink: 0; }
.link-output-stats { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin-top: 10px; color: #727d77; font-size: 12px; }
.link-output-stats b { color: #34483c; }
.link-empty { padding: 28px 0; }
.link-hint { color: #727d77; margin: 18px 0; }
.allocation-editor { margin: 20px 0; }
.allocation-editor h3 { font-size: 15px; margin: 0 0 12px; }
@media (max-width: 540px) {
  .editor-line { flex-wrap: wrap; }
  .link-toolbar { align-items: stretch; flex-direction: column; gap: 10px; }
  .link-filters { grid-template-columns: minmax(0, 1fr); max-width: none; }
  .link-list { max-height: 300px; }
  .link-output { flex-wrap: wrap; gap: 12px; padding: 12px; }
  .link-output-info { width: 100%; }
  .link-output > .n-checkbox { margin-left: auto; }
}
</style>
