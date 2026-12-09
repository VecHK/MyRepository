import request, { baseURL } from 'web/utils/request'
import type { FilterRule } from 'server/core/ItemPool'
import type { Item } from 'server/core/Item'
import type { ActionName, ActionPayload, ActionRouteTable } from 'server/api'
import type { FileID } from 'server/core/File'
import type { ImageDimession } from 'server/utils/generate-image'

Object.assign(window, { requestAction })

export function requestAction<N extends ActionName>(
  action: N,
  payload?: ActionPayload<N>,
) {
  type D = Awaited<ReturnType<ActionRouteTable[N]>>
  return request<D>({
    method: 'POST',
    url: 'action',
    data: {
      action,
      payload,
    },
  })
}

export function fileId2Url(f_id: FileID): string {
  return baseURL`files/${f_id}`
}
