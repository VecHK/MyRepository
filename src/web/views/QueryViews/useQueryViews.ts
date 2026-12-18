import { useCallback, useEffect, useRef, useState } from 'react'

import { parseRawItem, parseRawItems } from 'server/core/Item'
import type { ItemID, Item_raw } from 'server/core/Item'
import { requestAction } from 'web/api/action'
import type { LibraryViewId } from '../Library/display'
import { DEFAULT_LIBRARY_VIEW_ID } from '../Library/view-registry'
import {
  getListingPreference,
  type ListingData,
} from '../ListingBar/listing-data'
import {
  QUERY_VIEW_TAG_NAME,
  QUERY_VIEW_VIEW_MODE_ATTRIBUTE,
  getNextQueryViewIndex,
  parseQueryView,
  serializeQueryViewListing,
  sortQueryViews,
  withQueryViewAttributes,
  type QueryView,
} from './query-view-data'

export function useQueryViews() {
  const [views, setViews] = useState<QueryView[]>([])
  const [loading, setLoading] = useState(true)
  const views_ref = useRef<QueryView[]>(views)
  views_ref.current = views
  const view_write_queue_ref = useRef(new Map<ItemID, Promise<void>>())

  const replaceViews = useCallback((next_views: QueryView[]) => {
    views_ref.current = next_views
    setViews(next_views)
  }, [])

  const createView = useCallback(async (
    name: string,
    listing: ListingData,
    index: number,
  ): Promise<QueryView> => {
    const tag = await requestAction(
      'getTagIfNoexistsWillCreateIt',
      QUERY_VIEW_TAG_NAME,
    )
    const raw_item = await requestAction('addItem', {
      title: name,
      tags: [tag.id],
      attributes: {
        listing: serializeQueryViewListing(listing),
        index,
        [QUERY_VIEW_VIEW_MODE_ATTRIBUTE]: DEFAULT_LIBRARY_VIEW_ID,
      },
      cover: null,
      original: null,
      cover_width: 0,
      cover_height: 0,
      parent: null,
      release_date: null,
    })
    return parseQueryView(
      parseRawItem(raw_item as any as Item_raw)
    )
  }, [])

  const loadViews = useCallback(async () => {
    setLoading(true)
    try {
      const tag = await requestAction('getTagByName', QUERY_VIEW_TAG_NAME)
      if (tag === null) {
        const default_view = await createView(
          '默认',
          getListingPreference(),
          0,
        )
        replaceViews([default_view])
        return
      }

      const raw_items = await requestAction('listingItemAdvanced', {
        after_id: undefined,
        filter_groups: [{
          invert: false,
          logic: 'and',
          rules: [{
            name: 'has_tag',
            input: tag.id,
            logic: 'and',
            invert: false,
          }],
        }],
        sort_by: 'id',
        desc: false,
        limit: 1000,
      })
      const items = parseRawItems(raw_items as any as Item_raw[])
      let loaded_views = sortQueryViews(items.map(parseQueryView))

      if (loaded_views.length === 0) {
        const default_view = await createView(
          '默认',
          getListingPreference(),
          0,
        )
        loaded_views = [default_view]
      }

      replaceViews(loaded_views)
    } catch (error) {
      console.warn('加载查询视图失败', error)
      replaceViews([])
    } finally {
      setLoading(false)
    }
  }, [createView, replaceViews])

  useEffect(() => {
    loadViews()
  }, [loadViews])

  const writeViewAttributes = useCallback((
    view_id: ItemID,
    make_next_view: (view: QueryView) => QueryView | null,
  ): Promise<void> => {
    const previous = view_write_queue_ref.current.get(view_id) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(async () => {
      const view = views_ref.current.find(item => item.id === view_id)
      if (view === undefined) {
        return
      }
      const next_view = make_next_view(view)
      if (next_view === null) {
        return
      }
      await requestAction('updateItem', {
        id: view_id,
        data: { attributes: next_view.attributes },
      })
      replaceViews(views_ref.current.map(item => (
        item.id === view_id
          ? withQueryViewAttributes(item, next_view.attributes)
          : item
      )))
    })
    view_write_queue_ref.current.set(view_id, next.catch(() => undefined))
    return next
  }, [replaceViews])

  const addView = useCallback(async (
    name: string,
    listing: ListingData,
  ): Promise<QueryView> => {
    const view = await createView(
      name,
      listing,
      getNextQueryViewIndex(views_ref.current),
    )
    replaceViews(sortQueryViews([...views_ref.current, view]))
    return view
  }, [createView, replaceViews])

  const updateViewListing = useCallback(async (
    view: QueryView,
    listing: ListingData,
  ) => {
    await writeViewAttributes(view.id, current => withQueryViewAttributes(current, {
      ...current.attributes,
      listing: serializeQueryViewListing(listing),
    }))
  }, [writeViewAttributes])

  const updateViewMode = useCallback(async (
    view_id: ItemID,
    view_mode: LibraryViewId,
  ) => {
    await writeViewAttributes(view_id, current => (
      current.view_mode === view_mode
        ? null
        : withQueryViewAttributes(current, {
            ...current.attributes,
            [QUERY_VIEW_VIEW_MODE_ATTRIBUTE]: view_mode,
          })
    ))
  }, [writeViewAttributes])

  const deleteView = useCallback(async (
    view_id: ItemID,
    fallback_listing: ListingData,
  ): Promise<QueryView[]> => {
    await requestAction('deleteItem', view_id)

    let remaining = views_ref.current.filter(view => view.id !== view_id)
    if (remaining.length === 0) {
      const default_view = await createView('默认', fallback_listing, 0)
      remaining = [default_view]
    }
    remaining = sortQueryViews(remaining)
    replaceViews(remaining)
    return remaining
  }, [createView, replaceViews])

  return {
    views,
    loading,
    addView,
    updateViewListing,
    updateViewMode,
    deleteView,
  }
}
