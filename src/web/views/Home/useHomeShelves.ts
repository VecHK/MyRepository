import { useEffect, useState } from 'react'

import type { Item } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import { withContentPolicyFilter } from 'web/content-policy'
import { buildServerFilterGroups } from '../ListingBar/filter-data'
import type { QueryView } from '../QueryViews/query-view-data'
import { buildQueryViewExclusion } from '../RankQuery/query'
import { loadHomeListing } from './home-listing'

export type HomeShelfState = {
  items: Item[]
  loading: boolean
  error: unknown
}

export type HomeCustomShelfState = HomeShelfState & {
  view: QueryView
}

const CUSTOM_SHELF_ITEM_LIMIT = 30

export function useHomeShelves({
  views,
  refresh_key = 0,
  content_filter,
}: {
  views: QueryView[]
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [custom, setCustom] = useState<HomeCustomShelfState[]>([])

  useEffect(() => {
    let active = true
    const initial = views.map(view => ({
      view,
      items: [],
      loading: true,
      error: null,
    }))
    setCustom(previous => initial.map(shelf => {
      const existing = previous.find(entry => entry.view.id === shelf.view.id)
      return existing?.view.listing === shelf.view.listing ? { ...existing, view: shelf.view } : shelf
    }))

    for (const view of views) {
      const filter_groups = [
        ...buildServerFilterGroups(
          view.listing.value_table,
          view.listing.client_filter_rules,
        ),
        buildQueryViewExclusion(),
      ]
      void loadHomeListing(
        withContentPolicyFilter(filter_groups, content_filter),
        view.listing.sort_by,
        view.listing.desc,
        CUSTOM_SHELF_ITEM_LIMIT,
      ).then(items => {
        if (!active) {
          return
        }
        setCustom(prev => prev.map(shelf => (
          shelf.view.id === view.id
            ? { ...shelf, items, loading: false, error: null }
            : shelf
        )))
      }).catch(error => {
        if (!active) {
          return
        }
        setCustom(prev => prev.map(shelf => (
          shelf.view.id === view.id
            ? { ...shelf, loading: false, error }
            : shelf
        )))
      })
    }

    return () => {
      active = false
    }
  }, [content_filter, views, refresh_key])

  return {
    custom,
  }
}
