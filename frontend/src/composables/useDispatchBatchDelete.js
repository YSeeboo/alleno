import { computed, ref, watch } from 'vue'
import { useDialog, useMessage } from 'naive-ui'

export function useDispatchBatchDelete({ order, items, isPending, sending, getBlockReason, remove, refresh }) {
  const dialog = useDialog()
  const message = useMessage()
  const checkedItemIds = ref([])
  const deletingItems = ref(false)
  const checkedItems = computed(() => {
    const selected = new Set(checkedItemIds.value)
    return items.value.filter(row => selected.has(row.id))
  })
  const selectionColumn = {
    type: 'selection',
    disabled: row => deletingItems.value || sending.value || !!getBlockReason(row),
  }

  watch([() => order.value?.id, isPending], () => { checkedItemIds.value = [] })
  watch(items, rows => {
    const ids = new Set(rows.map(row => row.id))
    checkedItemIds.value = checkedItemIds.value.filter(id => ids.has(id))
  })

  function validateSelection(rows) {
    const blocked = rows.find(row => getBlockReason(row))
    if (blocked) {
      message.warning(`${blocked.part_name || blocked.part_id}：${getBlockReason(blocked)}`)
      return false
    }
    if (rows.length === items.value.length) {
      message.warning('单据至少要保留一条发出明细，请调整勾选')
      return false
    }
    return true
  }

  function confirmDeleteItems() {
    const rows = checkedItems.value
    if (!isPending() || sending.value || deletingItems.value || !rows.length || !validateSelection(rows)) return
    const orderId = order.value.id
    const ids = new Set(rows.map(row => row.id))
    dialog.warning({
      title: '确认批量删除',
      content: `确认从 ${orderId} 删除选中的 ${ids.size} 条发出明细？`,
      positiveText: '删除',
      negativeText: '取消',
      onPositiveClick: async () => {
        if (!isPending() || order.value.id !== orderId || sending.value || deletingItems.value) return
        const current = items.value.filter(row => ids.has(row.id))
        if (current.length !== ids.size) {
          message.warning('发出明细已变更，请重新勾选')
          return
        }
        if (!validateSelection(current)) return

        deletingItems.value = true
        try {
          await remove(orderId, [...ids])
          message.success(`已删除 ${ids.size} 条发出明细`)
          if (order.value?.id !== orderId) return
          items.value = items.value.filter(row => !ids.has(row.id))
          checkedItemIds.value = []
          try {
            await refresh()
          } catch (_) {
            message.warning('明细已删除，部分数据刷新失败，请刷新页面核对')
          }
        } catch (error) {
          const detail = error.response?.data?.detail
          message.error(typeof detail === 'string' ? detail : '批量删除失败，请刷新页面后核对')
        } finally {
          deletingItems.value = false
        }
      },
    })
  }

  return { checkedItemIds, checkedItems, deletingItems, selectionColumn, confirmDeleteItems }
}
