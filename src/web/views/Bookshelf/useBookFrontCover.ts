import { useMemo } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import { getPageDirection, type PageDirection } from 'web/utils/page-direction'
import {
  getBookFrontThumb,
  getBookTexture,
  isBookTextureV2,
} from './book-texture'

export type BookFrontCoverState = {
  url: string | null
  pending: boolean
}

export function getInitialBookFrontCoverState(
  item: Item,
  direction: PageDirection,
): BookFrontCoverState {
  const config = getBookTexture(item)
  if (!isBookTextureV2(config)) {
    return { url: null, pending: false }
  }
  return {
    url: fileId2Url(getBookFrontThumb(config, direction).file_id),
    pending: false,
  }
}

export function shouldUseFallbackCover(
  front: BookFrontCoverState,
): boolean {
  return !front.pending && front.url === null
}

export function useBookFrontCover(item: Item): BookFrontCoverState {
  const direction = getPageDirection(item) ?? 'rtl'
  return useMemo(
    () => getInitialBookFrontCoverState(item, direction),
    [item, direction],
  )
}
