import request, { baseURL } from 'web/utils/request'
import type { Item } from '../../shared/item'
import { formatBlobId, isBlobId } from '../../shared/blob-id'
import { repositoryAction } from './repository-actions'
import type { ActionName, ActionPayload, ActionRouteTable } from 'server/api'
import { parseActionResponse, type Serialized } from './action-response'

if (typeof window !== 'undefined') Object.assign(window, { requestAction })

/**
 * Calls an action and returns its decoded result. Although the server action
 * types describe the in-process result, JSON turns Dates into strings; the
 * wire shape is modeled by Serialized<T> and normalized once here.
 */
export function requestAction<N extends ActionName>(
  action: N,
  payload?: ActionPayload<N>,
  original?: Item,
) {
  return repositoryAction(sendAction, action, payload, original)
}

function sendAction<N extends ActionName>(action: N, payload?: ActionPayload<N>) {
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
  return baseURL`blobs/${encodeURIComponent(isBlobId(blob_id) ? formatBlobId(blob_id) : blob_id)}`
}
