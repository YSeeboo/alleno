export const demands = [
  { id: 'necklace', name: '珍珠吊坠项链', code: 'SP-0012', purpose: '商品制作', unit: '条', quantity: 150 },
  { id: 'earrings', name: '小圆环耳饰', code: 'SP-0018', purpose: '商品制作', unit: '对', quantity: 36 },
  { id: 'bracelet', name: '贝珠细链手链', code: 'SP-0024', purpose: '商品制作', unit: '条', quantity: 30 },
  { id: 'gold', name: '测试配件 C_金色', code: 'PJ-X-00005-G', purpose: '配件备料', parent: '测试 C · SP-0009', unit: '个', quantity: 30 },
  { id: 'chain', name: '浅金延长链', code: 'PJ-LT-00012-G', purpose: '配件备料', parent: '珍珠吊坠项链 · SP-0012', unit: '条', quantity: 40 },
]

export const jobs = [
  { id: 'HC-0216', type: 'handcraft', vendor: '拾光手作', stage: 'processing', sent: '07-12', outputs: [
    { id: 'pendant', demand: 'necklace', planned: 100, share: 30, others: 30, loss: 0, receipts: [{ date: '07-13', quantity: 55 }, { date: '07-16', quantity: 25 }] },
    { id: 'rings', demand: 'earrings', planned: 36, share: 36, others: 0, loss: 0, receipts: [{ date: '07-15', quantity: 20 }] },
  ] },
  { id: 'EP-0128', type: 'plating', vendor: '晨光电镀', stage: 'processing', sent: '07-13', outputs: [
    { id: 'gold', demand: 'gold', planned: 50, share: 20, others: 15, loss: 0, receipts: [{ date: '07-15', quantity: 32 }] },
  ] },
  { id: 'HC-0209', type: 'handcraft', vendor: '拾光手作', stage: 'completed', sent: '07-07', outputs: [
    { id: 'short', demand: 'necklace', planned: 100, share: 60, others: 30, loss: 20, receipts: [{ date: '07-11', quantity: 50 }, { date: '07-14', quantity: 30 }] },
  ] },
  { id: 'HC-0221', type: 'handcraft', vendor: '青禾工坊', stage: 'pending', sent: null, outputs: [
    { id: 'pearls', demand: 'necklace', planned: 20, share: 20, others: 0, loss: 0, receipts: [] },
  ] },
  { id: 'EP-0120', type: 'plating', vendor: '晨光电镀', stage: 'completed', sent: '07-06', outputs: [
    { id: 'chains', demand: 'chain', planned: 40, share: 40, others: 0, loss: 0, receipts: [{ date: '07-11', quantity: 40 }] },
  ] },
]

export const candidates = [
  { id: 'EP-0142', type: 'plating', vendor: '晨光电镀', stage: 'pending', sent: null, outputs: [
    { id: 'gold-extra', demand: 'gold', planned: 60, share: 0, others: 30, loss: 0, receipts: [] },
  ] },
  { id: 'EP-0005', type: 'plating', vendor: '星河电镀', stage: 'processing', sent: '07-12', outputs: [
    { id: 'white', product: { name: '测试配件 C_白K', code: 'PJ-X-00005-S', purpose: '配件备料', unit: '个' }, planned: 999, share: 0, others: 0, loss: 0, receipts: [] },
  ] },
]
