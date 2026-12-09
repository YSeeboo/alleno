import test from 'node:test'
import assert from 'node:assert/strict'
import { receiptCheckNotices } from '../src/utils/productionAllocation.js'

const notices = (check, source = {}, order = 'OR-A') => receiptCheckNotices({
  unit: '个', allocations: [{ order_id: 'OR-A', quantity: 30 }], receipt_check: check, ...source,
}, order)

test('加工中只显示待回收，已确认损耗不再当作待回收', () => {
  assert.deepEqual(notices({ pending_receipt: '3.0000' }, { loss: 2 }), [{ text: '待回收 3 个', warning: false }])
  assert.deepEqual(notices({ pending_receipt: 0 }, { loss: 5 }), [{ text: '有损耗，待加工单结清', warning: false }])
  assert.deepEqual(notices({ pending_receipt: null }, { loss: 5 }), [])
})

test('结清后区别整条少收和本单的来源缺口，保留配件小数单位', () => {
  const check = { production_shortfall: '5.7500', customer_shortfall: '1.2500', customer_order_count: 1 }
  assert.deepEqual(notices(check, { unit: '米' }).map(n => n.text), [
    '已结清 · 整条少收 5.75 米', '本单从此来源少 1.25 米，请核对备货',
  ])
  assert.match(notices(check, {}, 'OR-B')[1].text, /未计为本单缺口/)
})

test('多个订单不自动分摊；够覆盖客户安排时不报客户缺口；未知归属保留核对提示', () => {
  const check = { production_shortfall: 15, customer_shortfall: 15, customer_order_count: 2 }
  const shared = notices(check, { allocations: [{ order_id: 'OR-A', quantity: 60 }, { order_id: 'OR-B', quantity: 40 }] })
  assert.equal(shared[1].text, '全部客户安排合计差 15 个，待人工核对归属')
  assert.doesNotMatch(shared.map(n => n.text).join(' '), /本单.*少/)
  assert.deepEqual(notices({ ...check, production_shortfall: 10, customer_shortfall: 0 })[1], {
    text: '实收数量仍够覆盖已安排的客户份额', warning: false,
  })
  assert.match(notices({ ...check, customer_shortfall: null })[1].text, /暂无法比较/)
  assert.deepEqual(notices({ ...check, production_shortfall: 0, customer_shortfall: 0 }, { loss: 5 }), [])
})
