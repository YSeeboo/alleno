import { computed, h, ref } from 'vue'
import ProductionAllocationCell from '@/components/fulfillment/ProductionAllocationCell.vue'
import { useAuthStore } from '@/stores/auth'

export function useProductionAllocations(sourceType, order, message) {
  const productionUses = ref(null)
  const allocationDialog = ref(null)
  const auth = useAuthStore()
  const canAllocate = computed(() => auth.hasPermission('orders') && !order.value?.archived_at &&
    ['pending', 'processing'].includes(order.value?.status))
  const sourcesById = computed(() => new Map((productionUses.value?.sources || [])
    .map(source => [source.source_item_id, source])))

  function openAllocation(itemId = null, legacyLink = null) {
    if (canAllocate.value) allocationDialog.value = { orderId: order.value.id, itemId, legacyLink }
  }

  const refreshAllocations = () => productionUses.value?.load()

  function finishAllocation() {
    const converted = allocationDialog.value?.legacyLink
    allocationDialog.value = null
    message.success(converted ? '旧整行关联已转换，未改变库存或实收' : '已保存订单份额，未改变库存或实收')
  }

  const renderAllocationCell = row => h(ProductionAllocationCell, {
    source: sourcesById.value.get(row.id), sourceType, canEdit: canAllocate.value,
    loading: productionUses.value?.loading ?? true, error: productionUses.value?.error,
    onAllocate: () => openAllocation(row.id), onConvert: link => openAllocation(row.id, link),
  })

  return { productionUses, allocationDialog, canAllocate, openAllocation, refreshAllocations, finishAllocation, renderAllocationCell }
}
