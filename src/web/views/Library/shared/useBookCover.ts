import { useCallback, useRef } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import { useQueueload } from 'web/utils/queue-load'
import type { CoverClickEvent } from '../types'

export function useBookCover(item: Item) {
  const cover_ref = useRef<HTMLDivElement>(null)
  const [thumb_loaded, thumb] = useQueueload(
    item.cover === null ? undefined : fileId2Url(item.cover),
  )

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
    get_click_event,
  }
}
