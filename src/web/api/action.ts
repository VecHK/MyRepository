import request, { baseURL } from 'web/utils/request'
import type { FilterRule } from '../../shared/filter'
import type { ActionName, ActionPayload, ActionRouteTable } from 'server/v3/api'
import { parseActionResponse, type Serialized } from './action-response'

Object.assign(window, { requestAction })

/**
 * Calls an action and returns its decoded result. Although the server action
 * types describe the in-process result, JSON turns Dates into strings; the
 * wire shape is modeled by Serialized<T> and normalized once here.
 */
export function requestAction<N extends ActionName>(
  action: N,
  payload?: ActionPayload<N>,
) {
  type D = Awaited<ReturnType<ActionRouteTable[N]>>
  return request<Serialized<D>>({
    method: 'POST',
    url: 'action',
    data: {
      action,
      payload,
    },
  }).then(data => parseActionResponse<D>(data))
}

export function blobUrl(blob_id: string): string {
  return baseURL`blobs/${encodeURIComponent(blob_id)}`
}
