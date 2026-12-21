import { useCallback, useRef } from 'react'

import type { Item } from '../../../../shared/item'
import { blobUrl } from 'web/api/action'
import { useQueueload } from 'web/utils/queue-load'
import { useGridMeasurementPending } from './grid-measurement-readiness'
import {
  shouldUseFallbackCover,
  useBookFrontCover,
  type BookFrontCoverState,
} from '../../Bookshelf/useBookFrontCover'
import type { CoverClickEvent } from '../types'

export function useBookCover(item: Item, prefer_book_front = true) {
  const cover_ref = useRef<HTMLDivElement>(null)
  const front = prefer_book_front
    ? useBookFrontCover(item)
    : { url: null, pending: false } satisfies BookFrontCoverState
  const fallback_src = item.cover === null ? undefined : blobUrl(item.cover.blob_id)
  const [fallback_status, fallback_thumb] = useQueueload(
    shouldUseFallbackCover(front) ? fallback_src : undefined,
  )
  const fallback_loaded = fallback_status === 'LOADED'
  const thumb = front.url ?? (front.pending ? undefined : fallback_thumb)
  const thumb_loaded = front.url !== null || (
    !front.pending && fallback_loaded
  )
  const has_display_cover = front.pending
    ? false
    : front.url !== null || (
      shouldUseFallbackCover(front) && item.cover !== null
    )
  const cover_load_pending = front.pending || (
    shouldUseFallbackCover(front)
    && item.cover !== null
    && fallback_status === 'LOADING'
  )
  useGridMeasurementPending(cover_load_pending)

  const get_click_event = useCallback((): CoverClickEvent | null => {
    const cover = cover_ref.current
    if (cover === null) {
      return null
    }
    const rect = cover.getBoundingClientRect()
    return {
      from: {
        height: rect.height,
        width: rect.width,
        top: rect.top,
        left: rect.left,
      },
      thumbBlobUrl: thumb ?? '',
    }
  }, [thumb])

  return {
    cover_ref,
    thumb,
    thumb_loaded,
    has_display_cover,
    get_click_event,
  }
}
