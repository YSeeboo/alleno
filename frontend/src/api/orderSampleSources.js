import api from './index'

const orderPath = id => `/orders/${encodeURIComponent(id)}`
const path = id => `${orderPath(id)}/sample-sources`
const silent = { _silentError: true }

export const listSampleSources = orderId => api.get(path(orderId), silent)
export const searchSampleSources = (orderId, sourceType, q) => api.get(`${orderPath(orderId)}/sample-source-options`, {
  ...silent, params: { source_type: sourceType, q },
})
export const createSampleSource = (orderId, data) => api.post(path(orderId), data, silent)
export const updateSampleNote = (orderId, id, data) => api.patch(`${path(orderId)}/${id}`, data, silent)
export const removeSampleSource = (orderId, id) => api.delete(`${path(orderId)}/${id}`, silent)
