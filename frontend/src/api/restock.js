import api from './index'

export const listRestockSummary = () =>
  api.get('/restock-requests/summary')

export const listRestockHistory = (params) =>
  api.get('/restock-requests/history', { params })

export const listHandcraftRestock = (handcraftOrderId) =>
  api.get(`/handcraft/${encodeURIComponent(handcraftOrderId)}/restock-requests`)

export const createRestock = (payload, config) =>
  api.post('/restock-requests', payload, config)

export const markRestockDone = (id, expectedRevision) =>
  api.patch(`/restock-requests/${id}`, { status: 'done', expected_revision: expectedRevision })

export const deleteRestock = (id) =>
  api.delete(`/restock-requests/${id}`)

export const registerRestock = (items) =>
  api.post('/restock-requests/registrations', { items })

export const updateRestockShortfall = (id, qty, expectedRevision) =>
  api.put(`/restock-requests/${id}/shortfall`, { shortfall_qty: qty, expected_revision: expectedRevision })
