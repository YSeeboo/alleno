import api from './index'

const orderPath = orderId => `/orders/${encodeURIComponent(orderId)}`
const materialsPath = orderId => `${orderPath(orderId)}/dedicated-materials`
const silent = { _silentError: true }

export const listDedicatedMaterials = orderId => api.get(materialsPath(orderId), silent)
export const searchDedicatedMaterialParts = (orderId, q) => api.get(`${orderPath(orderId)}/dedicated-material-options`, { ...silent, params: { q } })
export const createDedicatedMaterial = (orderId, data) => api.post(materialsPath(orderId), data, silent)
export const updateDedicatedMaterial = (orderId, id, data) => api.put(`${materialsPath(orderId)}/${id}`, data, silent)
export const deleteDedicatedMaterial = (orderId, id) => api.delete(`${materialsPath(orderId)}/${id}`, silent)
