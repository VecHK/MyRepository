import { useCallback, useEffect, useState } from 'react'

import { parseRawItem, parseRawItems } from 'server/core/Item'
import type { ItemID, Item_raw } from 'server/core/Item'
import { requestAction } from 'web/api/action'
import {
  getListingPreference,
  type ListingData,
} from '../ListingBar/listing-data'
import {
  QUERY_VIEW_TAG_NAME,
  getNextQueryViewIndex,
  parseQueryView,
  serializeQueryViewListing,
  sortQueryViews,
  type QueryView,
} from './query-view-data'

export function useQueryViews() {
  const [views, setViews] = useState<QueryView[]>([])
  const [loading, setLoading] = useState(true)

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
        setViews([default_view])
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

      setViews(loaded_views)
    } catch (error) {
      console.warn('加载查询视图失败', error)
      setViews([])
    } finally {
      setLoading(false)
    }
  }, [createView])

  useEffect(() => {
    loadViews()
  }, [loadViews])

  const addView = useCallback(async (
    name: string,
    listing: ListingData,
  ): Promise<QueryView> => {
    const view = await createView(
      name,
      listing,
      getNextQueryViewIndex(views),
    )
    setViews(prev => sortQueryViews([...prev, view]))
    return view
  }, [createView, views])

  const updateViewListing = useCallback(async (
    view: QueryView,
    listing: ListingData,
  ) => {
    const attributes = {
      ...view.attributes,
      listing: serializeQueryViewListing(listing),
    }
    await requestAction('updateItem', {
      id: view.id,
      data: { attributes },
    })
    setViews(prev => prev.map(item => (
      item.id === view.id
        ? { ...item, attributes, listing }
        : item
    )))
  }, [])

  const deleteView = useCallback(async (
    view_id: ItemID,
    fallback_listing: ListingData,
  ): Promise<QueryView[]> => {
    await requestAction('deleteItem', view_id)

    let remaining = views.filter(view => view.id !== view_id)
    if (remaining.length === 0) {
      const default_view = await createView('默认', fallback_listing, 0)
      remaining = [default_view]
    }
    remaining = sortQueryViews(remaining)
    setViews(remaining)
    return remaining
  }, [createView, views])

  return {
    views,
    loading,
    addView,
    updateViewListing,
    deleteView,
  }
}
