<template>
  <div class="allocation-cell">
    <small v-if="error">份额加载失败</small>
    <small v-if="!source && !error">{{ loading ? '加载中…' : '—' }}</small>
    <template v-if="source">
      <div v-for="row in shareRows" :key="row.orderId" class="allocation-row">
        <router-link :to="orderLocation(row.orderId)">{{ row.orderId }}</router-link>
        <span>{{ row.quantity }} {{ source.unit }}</span>
      </div>
      <div v-for="link in source.legacy_order_links || []" :key="link.link_id" class="allocation-row">
        <router-link :to="orderLocation(link.order_id)">{{ link.order_id }}</router-link>
        <span>旧整行关联</span>
        <n-button v-if="canEdit && link.can_convert" text type="primary" size="tiny" :disabled="loading || !!error" @click="emit('convert', link)">转为数量分配</n-button>
      </div>
      <div v-for="orderId in legacyBatchOrders" :key="orderId" class="allocation-row">
        <router-link :to="orderLocation(orderId)">{{ orderId }}</router-link>
        <span>旧批次关联</span>
      </div>
      <small v-if="source.legacy_claim && !source.legacy_order_links?.length && !legacyBatchOrders.length">旧归属待核对</small>
      <small v-for="entry in source.legacy_conversions || []" :key="entry.link_id">{{ entry.order_id }}：旧关联已转换</small>
      <small v-if="source.public_unallocated != null">未分配 {{ source.public_unallocated }} {{ source.unit }}</small>
      <n-button v-if="canEdit && !source.legacy_claim" text type="primary" size="tiny" :disabled="loading || !!error" @click="emit('allocate')">{{ shareRows.length ? '调整／新增分配' : '分配给订单' }}</n-button>
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { orderShareRows } from '@/utils/productionAllocation'

const props = defineProps({ source: Object, sourceType: String, canEdit: Boolean, loading: Boolean, error: String })
const emit = defineEmits(['allocate', 'convert'])
const shareRows = computed(() => orderShareRows(props.source?.allocations))
const legacyBatchOrders = computed(() => (props.source?.linked_order_ids || [])
  .filter(id => !props.source.legacy_order_links?.some(link => link.order_id === id)))
const orderLocation = id => ({ path: `/orders/${encodeURIComponent(id)}/production`, hash: `#${props.sourceType}-production` })
</script>

<style scoped>
.allocation-cell { display: grid; gap: 4px; justify-items: start; }
.allocation-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; }
.allocation-row a { color: #1767b5; }
small { color: #64748b; }
</style>
