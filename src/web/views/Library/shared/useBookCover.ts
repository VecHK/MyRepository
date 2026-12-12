import { useCallback, useRef } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import { useQueueload } from 'web/utils/queue-load'
import { useBookFrontCover } from '../../Bookshelf/useBookFrontCover'
import type { CoverClickEvent } from '../types'

export function useBookCover(item: Item, prefer_book_front = true) {
  const cover_ref = useRef<HTMLDivElement>(null)
  const front_thumb = prefer_book_front ? useBookFrontCover(item) : null
  const fallback_src = item.cover === null ? undefined : fileId2Url(item.cover)
  const [fallback_loaded, fallback_thumb] = useQueueload(
    front_thumb === null ? fallback_src : undefined,
  )
  const thumb = front_thumb ?? fallback_thumb
  const thumb_loaded = front_thumb !== null || fallback_loaded
  const has_display_cover = front_thumb !== null || item.cover !== null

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
      thumbBlobUrl: thumb,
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
