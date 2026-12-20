import request, { baseURL } from 'web/utils/request'
import type { FilterRule } from 'server/core/ItemPool'
import type { Item } from 'server/core/Item'
import type { ActionName, ActionPayload, ActionRouteTable } from 'server/api'
import type { FileID } from 'server/core/File'
import type { ImageDimession } from 'server/utils/generate-image'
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

export function fileId2Url(f_id: FileID): string {
  return baseURL`files/${f_id}`
}
