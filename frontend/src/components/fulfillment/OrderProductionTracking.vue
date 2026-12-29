<template>
  <n-alert v-if="reviews.length" type="warning" :bordered="false" class="wf-notice" :title="`需核对 · ${reviews.length} 项产出`">
    <div class="review-list">
      <div v-for="{ source, warnings } in reviews" :key="`${source.source_type}:${source.source_item_id}`" class="review-row">
        <div class="review-summary">
          <strong>{{ source.production_order_id }} · {{ source.product_name }}<span class="review-product-id">（{{ source.product_id }}）</span></strong>
          <ul><li v-for="warning in warnings" :key="warning">{{ warning }}</li></ul>
        </div>
        <n-button text type="primary" :aria-label="`查看原单 ${source.production_order_id} 待核对产出 ${source.source_item_id}`" @click="$emit('source', source)">查看原单</n-button>
      </div>
    </div>
    <small>这是加工回货核对，不是待出货数量。</small>
  </n-alert>

  <section :id="id" tabindex="-1" class="tracking" aria-labelledby="tracking-title">
    <header class="tracking-head">
      <h3 id="tracking-title">本单加工进度</h3>
      <p class="wf-section-description">按加工单查看，本单计划与整条回货分开显示；实收不自动分摊。</p>
      <n-select :value="type" :options="typeOptions" aria-label="加工类型" class="type-filter" @update:value="$emit('update:type', $event)" />
    </header>
    <div class="stage-filters" role="group" aria-label="加工状态">
      <n-button v-for="(label, value) in stages" :key="value" size="small" :type="stage === value ? 'primary' : 'default'" :secondary="stage === value" :aria-pressed="stage === value" @click="stage = value">
        {{ label }} <span class="ow-count">{{ stageCount(value) }}</span>
      </n-button>
    </div>
    <n-empty v-if="!visibleGroups.length" class="wf-empty" description="当前筛选下没有已关联的加工单" />
    <article v-for="(group, index) in visibleGroups" :key="group.key" class="ow-panel job">
      <details :open="isExpanded(group.key, index)">
        <summary :aria-label="`${group.order.production_order_id} 本单产出`" @click.prevent="expanded[group.key] = !isExpanded(group.key, index)">
          <span class="job-heading">
            <n-tag size="small" :bordered="false" :type="group.order.source_type === 'handcraft' ? 'success' : 'info'">{{ types[group.order.source_type] }}</n-tag>
            <strong>{{ group.order.production_order_id }}</strong>
            <span class="job-supplier">{{ group.order.supplier_name || '未填写商家' }}</span>
            <n-tag size="small" :bordered="false">{{ stages[group.order.status] || group.order.status }}</n-tag>
            <n-tag v-if="group.order.archived" size="small" :bordered="false">已归档</n-tag>
            <span class="ow-count">本单 {{ group.outputs.length }} 项</span>
          </span>
        </summary>
        <div v-for="output in group.outputs" :key="output.source.source_item_id" class="job-output">
          <div class="output-product">
            <ProductCell :line="{ ...output.source, id: output.source.source_item_id }" />
            <div class="output-purpose">
              <n-tag v-for="purpose in output.purposes" :key="purpose" size="small" :bordered="false">{{ purpose }}</n-tag>
              <small v-if="output.planned == null">{{ output.purposes.length ? output.note : `用途未记录 · ${output.note}` }}</small>
            </div>
          </div>
          <dl class="output-metrics">
            <div><dt>本单计划</dt><dd class="wf-green">{{ quantity(output.planned, output.source.unit) }}</dd></div>
            <div><dt>整条实收 / 计划</dt><dd>{{ quantity(output.source.received) }} / {{ quantity(output.source.planned, output.source.unit) }}</dd></div>
            <div>
              <dt>整条待回收</dt>
              <dd :class="{ 'wf-amber': Number(output.source.receipt_check?.pending_receipt) > 0 }">{{ quantity(output.source.receipt_check?.pending_receipt, output.source.unit) }}</dd>
              <small v-if="output.receiptNote">{{ output.receiptNote }}</small>
            </div>
          </dl>
          <div class="wf-actions output-actions">
            <n-button text type="primary" :aria-label="`查看原单 ${group.order.production_order_id} 产出 ${output.source.source_item_id}`" @click="$emit('source', output.source)">查看原单</n-button>
            <n-button v-if="canEdit(output.source)" text type="primary" @click="$emit('edit', output.source)">调整本单分配</n-button>
          </div>
        </div>
      </details>
    </article>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue'
import { NAlert, NButton, NEmpty, NSelect, NTag } from 'naive-ui'
import ProductCell from '@/components/fulfillment/ProductCell.vue'
import { productionTrackingGroups } from '@/utils/productionAllocation'

const props = defineProps({ id: String, type: String, orderId: String, sources: Array, canEdit: Function })
defineEmits(['update:type', 'source', 'edit'])
const stages = { processing: '加工中', pending: '待发出', completed: '已结清', all: '全部' }
const types = { handcraft: '手工', plating: '电镀' }
const typeOptions = [{ value: 'all', label: '全部类型' }, ...Object.entries(types).map(([value, label]) => ({ value, label }))]
const stage = ref('processing'), expanded = ref({})
const groups = computed(() => productionTrackingGroups(props.sources, props.orderId))
const reviews = computed(() => groups.value.flatMap(group => group.outputs.filter(output => output.warnings.length))
  .sort((a, b) => Number(b.source.status === 'completed') - Number(a.source.status === 'completed')))
const typedGroups = computed(() => groups.value.filter(group => props.type === 'all' || group.order.source_type === props.type))
const matchesStage = (group, value) => value === 'all' || group.order.status === value
const visibleGroups = computed(() => typedGroups.value.filter(group => matchesStage(group, stage.value)))
const stageCount = value => typedGroups.value.filter(group => matchesStage(group, value)).length
const isExpanded = (key, index) => expanded.value[key] ?? index < 2
const quantity = (value, unit) => value == null ? '—' : `${Number(value)}${unit ? ` ${unit}` : ''}`
</script>

<style scoped>
.review-list { max-height: 180px; overflow-y: auto; }
.review-row { display: flex; flex-wrap: wrap; gap: 2px 16px; justify-content: space-between; align-items: center; padding: 5px 0; }
.review-row + .review-row { border-top: 1px solid #ecdcbc; }
.review-summary { display: flex; flex-wrap: wrap; align-items: center; flex: 1; min-width: min(100%, 230px); gap: 0 14px; overflow-wrap: anywhere; }
.review-summary ul { display: flex; flex-wrap: wrap; column-gap: 22px; margin: 0; padding-inline-start: 17px; font-size: 12px; }
.tracking { scroll-margin-top: 16px; }
.tracking-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 10px; }
.tracking-head h3 { margin: 0; font-size: 16px; }
.tracking-head p { grid-column: 1; margin: 0; }
.type-filter { grid-column: 2; grid-row: 1 / span 2; width: 132px; }
.stage-filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.stage-filters .ow-count { margin-inline-start: 5px; }
.job + .job { margin-top: 10px; }
.job summary { padding: 12px 16px; cursor: pointer; }
.job summary:focus-visible { outline: 2px solid #1e7a5a; outline-offset: -2px; border-radius: 8px; }
.job-heading { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; max-width: calc(100% - 20px); vertical-align: middle; }
.job-supplier, .output-purpose small, .output-metrics small { color: #65716b; font-size: 12px; overflow-wrap: anywhere; }
.job-output { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto; align-items: center; gap: 12px 18px; padding: 12px 16px; border-top: 1px solid #ecefef; }
.output-product { min-width: 0; overflow-wrap: anywhere; }
.output-product :deep(.wf-product) { min-width: 0; }
.output-purpose { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.output-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 0; font-variant-numeric: tabular-nums; }
.output-metrics dt { color: #65716b; font-size: 12px; }
.output-metrics dd { margin: 2px 0 0; font-weight: 650; overflow-wrap: anywhere; }
.output-actions { gap: 8px 14px; }
@media (max-width: 950px) {
  .job-output { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .output-actions { grid-column: 1 / -1; }
}
@media (max-width: 640px) {
  .review-list { max-height: 124px; }
  .review-row { flex-wrap: nowrap; gap: 6px; }
  .review-summary { min-width: 0; }
  .review-product-id { display: none; }
  .review-row .n-button { font-size: 12px; }
  .type-filter { grid-row: 1; width: 110px; }
  .tracking-head p { grid-column: 1 / -1; }
  .stage-filters { gap: 4px; }
  .stage-filters .n-button { padding-inline: 5px; font-size: 12px; }
  .stage-filters .ow-count { margin-inline-start: 3px; }
  .job-output { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .job summary, .job-output { padding: 10px 12px; }
  .job-heading { gap: 4px 6px; }
  .output-product { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; }
  .output-actions { justify-content: flex-end; }
}
</style>
