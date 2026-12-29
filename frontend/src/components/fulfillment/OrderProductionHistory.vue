<template>
  <OrderSection v-if="showEmpty || historyError || batches.length || todos.length || historyExpanded.length" ref="historySection" title="已有批次与生产关联记录" tabindex="-1">
    <template #summary>
      <span v-if="historyError" class="wf-amber">历史加载失败</span>
      <span v-else-if="batches.some(batch => batch.missing_source)" class="wf-amber">原加工单缺失，待核对</span>
    </template>
    <slot />
    <n-collapse v-model:expanded-names="historyExpanded">
      <n-collapse-item title="查看原始记录（不计生产份额）" name="history">
        <n-alert v-if="historyError" type="error">{{ historyError }} <n-button text @click="loadHistory">重新加载记录</n-button></n-alert>
        <p class="wf-section-description">按原始记录保留，不推算为本单当前明细的生产份额，不自动预留或补记出货。后续新增制作通过「安排生产」逐明细安排。</p>
        <n-spin :show="loading">
          <n-empty v-if="!loading && !historyError && !batches.length && !todos.length" description="暂无已有批次或历史生产关联" class="wf-empty" />
          <n-collapse>
            <n-collapse-item v-for="batch in batches" :key="batch.id" :name="batch.id" :title="`批次 #${batch.id} · ${batch.created_at?.slice(0, 10) || ''} · ${batch.supplier_name || '尚未关联商家'}`">
              <n-alert v-if="batch.missing_source" type="warning" class="wf-notice">原加工单已不存在，保留原关联编号供核对，不自动清除或重新分配。</n-alert>
              <div class="wf-actions" style="margin-bottom:12px"><n-button size="small" @click="exportBatch(batch)">导出批次 PDF</n-button><router-link v-if="batch.handcraft_order_id" :to="{ path: `/handcraft/${batch.handcraft_order_id}`, query: { from_order: orderId } }">{{ batch.handcraft_order_id }} → 查看原加工单</router-link></div>
              <p v-for="j in batch.jewelries" :key="j.jewelry_id">{{ j.jewelry_id }} · {{ j.jewelry_name }} × {{ j.quantity }}</p>
              <div class="wf-table-wrap"><n-data-table :columns="historyColumns" :data="batch.items" :bordered="false" /></div>
            </n-collapse-item>
          </n-collapse>
          <div v-if="unbatched.length" class="wf-table-wrap" style="margin-top:16px"><n-data-table :columns="historyColumns" :data="unbatched" :bordered="false" /></div>
        </n-spin>
      </n-collapse-item>
    </n-collapse>
  </OrderSection>
</template>

<script setup>
import { computed, h, nextTick, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { NAlert, NButton, NCollapse, NCollapseItem, NDataTable, NEmpty, NSpin, useMessage } from 'naive-ui'
import OrderSection from '@/components/fulfillment/OrderSection.vue'
import { getTodo, getTodoBatches, downloadBatchPdf } from '@/api/orders'
import { renderNamedImage } from '@/utils/ui'

const props = defineProps({ orderId: { type: String, required: true }, showEmpty: Boolean })
const message = useMessage()
const batches = ref([]), todos = ref([]), historyError = ref(''), loading = ref(false)
const historyExpanded = ref([]), historySection = ref(null)
const unbatched = computed(() => todos.value.filter(todo => !batches.value.some(batch => batch.items.some(item => item.id === todo.id))))
const productionRoutes = { plating: 'plating', purchase: 'purchase-orders', handcraft: 'handcraft' }
const historyColumns = [
  { title: '配件', key: 'part_id', render: row => renderNamedImage(row.part_name || row.part_id, row.part_image, row.part_name || row.part_id, 32) },
  { title: '原清单数量', key: 'required_qty' },
  { title: '原生产关联', key: 'linked_production', render: row => h('div', { class: 'wf-actions' }, (row.linked_production || []).map(link => h(RouterLink, {
    to: { path: `/${productionRoutes[link.type]}/${link.order_id}`, query: { from_order: props.orderId } },
  }, () => `${link.order_id} · ${link.status || ''}`))) },
]

let historyRequest = 0
async function loadHistory() {
  const id = ++historyRequest
  historyError.value = ''; loading.value = true
  batches.value = []; todos.value = []
  try {
    const [batchResponse, todoResponse] = await Promise.all([getTodoBatches(props.orderId), getTodo(props.orderId)])
    if (id === historyRequest) {
      batches.value = batchResponse.data.batches || []
      todos.value = todoResponse.data || []
    }
  } catch (_) { if (id === historyRequest) historyError.value = '已有批次记录加载失败' }
  finally { if (id === historyRequest) loading.value = false }
}
async function exportBatch(batch) {
  const orderId = props.orderId
  try {
    const response = await downloadBatchPdf(orderId, batch.id)
    const url = URL.createObjectURL(response.data), link = document.createElement('a')
    link.href = url; link.download = `配件清单_${orderId}_批次${batch.id}.pdf`; link.click()
    URL.revokeObjectURL(url)
  } catch (_) { message.error('批次 PDF 导出失败') }
}
async function openHistory() {
  historyExpanded.value = ['history']
  await nextTick()
  historySection.value?.expand()
  await nextTick()
  historySection.value?.$el?.scrollIntoView({ block: 'start', behavior: 'auto' })
  historySection.value?.$el?.focus({ preventScroll: true })
}
watch(() => props.orderId, loadHistory, { immediate: true })
defineExpose({ openHistory })
</script>
