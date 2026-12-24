import { useCallback, useEffect, useRef, useState } from 'react'
import { useChanges } from '../../api/item-store'

import { parseRawItems } from '../../../shared/item'
import type { ContentItemView, ItemID, Item_raw } from '../../../shared/item'
import { requestAction } from 'web/api/action'

import {
  IMPORTED_IN_WHITEBOARD_TAG_NAME,
  defaultImportWhiteboardPosition,
  parseImportWhiteboardPosition,
} from './import-whiteboard-data'

const WHITEBOARD_ITEM_PAGE_SIZE = 200

export type ImportWhiteboardEntry = {
  item: ContentItemView
  x: number
  y: number
  has_position: boolean
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useImportWhiteboardItems() {
  const relations = useChanges('relations')
  const sequence = useRef(0)
  const [entries, setEntries] = useState<ImportWhiteboardEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async (background = false) => {
    const request = ++sequence.current
    if (!background) setLoading(true)
    setError(null)
    try {
      const tag = await requestAction('getTagByName', IMPORTED_IN_WHITEBOARD_TAG_NAME)
      if (request !== sequence.current) return
      if (tag === null) {
        setEntries([])
        return
      }

      const loaded: ImportWhiteboardEntry[] = []
      let after_id: ItemID | undefined
      for (;;) {
        const raw_items = await requestAction('listingItemAdvanced', {
          after_id,
          filter_groups: [{
            invert: false,
            logic: 'and',
            rules: [{
              input: tag.id,
              logic: 'and',
              invert: false,
              name: 'has_tag',
            }],
          }],
          sort_by: 'id',
          desc: false,
          limit: WHITEBOARD_ITEM_PAGE_SIZE,
        })
        const page = parseRawItems(raw_items as any as Item_raw[]) as ContentItemView[]
        for (const item of page) {
          const position = parseImportWhiteboardPosition(item.attributes)
          if (position === null) {
            loaded.push({
              item,
              ...defaultImportWhiteboardPosition(loaded.length),
              has_position: false,
            })
          } else {
            loaded.push({
              item,
              x: position.x,
              y: position.y,
              has_position: true,
            })
          }
        }
        if (page.length < WHITEBOARD_ITEM_PAGE_SIZE) {
          break
        }
        after_id = page[page.length - 1].id
      }
      if (request === sequence.current) setEntries(loaded)
    } catch (load_error) {
      if (request !== sequence.current) return
      console.error('加载白板项目失败', load_error)
      if (!background) setEntries([])
      setError(`加载白板项目失败：${errorMessage(load_error)}`)
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload(sequence.current > 0)
    return () => { sequence.current++ }
  }, [reload, relations])

  return {
    entries,
    setEntries,
    loading,
    error,
    reload,
  }
}
