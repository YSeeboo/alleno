<template>
  <n-modal :show="true" preset="card" title="手工回货明细" class="handcraft-progress-dialog"
    @update:show="value => { if (!value) emit('close') }">
    <ProductCell :line="line" />
    <p class="handcraft-dialog-note">本行手工安排 {{ outputQuantity(progress.allocated_qty) }} {{ outputUnit(progress.unit) }}</p>
    <p v-if="!canViewRecords" class="handcraft-dialog-note">查看分次回收单据和原单需要手工权限。</p>
    <article v-for="source in progress.sources" :key="source.handcraft_jewelry_item_id" class="handcraft-source">
      <header>
        <strong>{{ source.supplier_name }}</strong>
        <router-link v-if="canViewRecords" :to="`/handcraft/${encodeURIComponent(source.handcraft_order_id)}`">{{ source.handcraft_order_id }} ↗</router-link>
        <span v-else>{{ source.handcraft_order_id }}</span>
        <small>产出 #{{ source.handcraft_jewelry_item_id }}</small>
      </header>
      <p class="handcraft-source-metrics">
        <span>本行安排 {{ outputQuantity(source.allocated_qty) }} {{ outputUnit(progress.unit) }}</span>
        <span>整批实收 {{ outputQuantity(source.received_qty) }} / {{ outputQuantity(source.planned_qty) }} {{ outputUnit(source.unit) }}</span>
        <span>确认损耗 {{ outputQuantity(source.loss_qty) }} {{ outputUnit(source.unit) }}</span>
        <span>待回 {{ outputQuantity(source.pending_qty) }} {{ outputUnit(source.unit) }}</span>
      </p>
      <p v-if="source.attribution !== 'verified'" class="wf-amber">{{ attributionNotes[source.attribution] }}</p>
      <template v-if="canViewRecords">
        <template v-if="records[source.handcraft_jewelry_item_id]">
          <ul class="handcraft-receipt-list" aria-label="分次回收记录">
            <li v-for="record in records[source.handcraft_jewelry_item_id].items" :key="record.receipt_item_id">
              <router-link :to="`/handcraft-receipts/${encodeURIComponent(record.receipt_id)}`">{{ record.receipt_id }} ↗</router-link>
              <time :datetime="record.receipt_date">{{ record.receipt_date }}</time>
              <strong>{{ outputQuantity(record.qty) }} {{ outputUnit(record.unit) }}</strong>
              <small v-if="(record.unit || '').trim() !== source.unit" class="wf-amber">单据单位与产出不同，待核对</small>
            </li>
          </ul>
          <span v-if="records[source.handcraft_jewelry_item_id].loading" class="wf-muted" role="status">加载中…</span>
          <template v-else-if="records[source.handcraft_jewelry_item_id].error">
            分次记录加载失败 <n-button text type="primary" size="small" @click="loadRecords(source)">重试</n-button>
          </template>
          <p v-else-if="!records[source.handcraft_jewelry_item_id].total" class="handcraft-dialog-note">{{ emptyRecordsText(source) }}</p>
          <n-button v-else-if="records[source.handcraft_jewelry_item_id].items.length < records[source.handcraft_jewelry_item_id].total"
            text type="primary" size="small" @click="loadRecords(source)">加载更多</n-button>
        </template>
        <n-button v-else-if="source.dispatched" text type="primary" size="small" @click="loadRecords(source)">查看分次回收</n-button>
        <p v-else class="handcraft-dialog-note">{{ emptyRecordsText(source) }}</p>
      </template>
    </article>
  </n-modal>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { NButton, NModal } from 'naive-ui'
import ProductCell from '@/components/fulfillment/ProductCell.vue'
import { getHandcraftOutputReceipts } from '@/api/handcraftOutput'
import { useAuthStore } from '@/stores/auth'
import { outputQuantity, outputUnit } from '@/utils/handcraftOutput'

defineProps({ line: { type: Object, required: true }, progress: { type: Object, required: true } })
const emit = defineEmits(['close'])
const auth = useAuthStore()
const canViewRecords = computed(() => auth.hasPermission('handcraft'))
const attributionNotes = {
  shared: '共用批次或有公共未分配量，本单回货待确认。',
  legacy: '产出另有旧归属，本单回货待核对。',
  unit: '产出与订单单位不一致或缺失，本单回货待核对。',
  output: '产出与订单商品不一致，本单回货待核对。',
  quantity: '本行安排超过整批计划，本单回货待核对。',
}
const records = reactive({})
const emptyRecordsText = source => Number(source.received_qty) > 0 ? '暂无可追溯的分次记录' : '暂无分次回收记录'

async function loadRecords(source) {
  if (!canViewRecords.value || !source.dispatched) return
  const id = source.handcraft_jewelry_item_id
  records[id] ??= { items: [], total: 0, loading: false, error: false }
  const entry = records[id]
  if (entry.loading) return
  entry.loading = true
  entry.error = false
  try {
    const { data } = await getHandcraftOutputReceipts(id, { skip: entry.items.length, limit: 20 })
    entry.items.push(...data.items)
    entry.total = data.total
  } catch (_) {
    entry.error = true
  } finally {
    entry.loading = false
  }
}
</script>

<style scoped>
:global(.handcraft-progress-dialog) { width: min(620px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); }
:global(.handcraft-progress-dialog .n-card-content) { min-height: 0; overflow-y: auto; }
.handcraft-source { margin-top: 10px; padding: 10px 12px; border: 1px solid #ECEDEF; border-radius: 6px; font-size: 12px; }
.handcraft-source header, .handcraft-source-metrics { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
.handcraft-source header small, .handcraft-dialog-note, .handcraft-source-metrics { color: #66727B; }
.handcraft-source header a, .handcraft-receipt-list a { color: #1E7A5A; }
.handcraft-dialog-note { margin: 8px 0; font-size: 12px; }
.handcraft-source-metrics { margin: 6px 0; }
.handcraft-receipt-list { list-style: none; padding: 0; margin: 0; }
.handcraft-receipt-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px 12px; padding: 6px 0; border-top: 1px solid #ECEDEF; }
.handcraft-receipt-list li strong { margin-left: auto; }
</style>
