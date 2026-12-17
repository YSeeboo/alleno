import api from './index'

const path = (kind, id) => `/${kind === 'jewelry' ? 'jewelries' : 'parts'}/${id}/batch-series-copy`

export const previewSeriesCopy = (kind, id) => api.get(path(kind, id), { _silentError: true })
export const saveSeriesCopy = (kind, id, body) => api.post(path(kind, id), body, { _silentError: true })
