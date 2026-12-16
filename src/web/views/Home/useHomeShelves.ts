import { useEffect, useState } from 'react'

import { parseRawItems } from 'server/core/Item'
import type { Item, Item_raw } from 'server/core/Item'
import type { FilterGroup, ItemIndexedField } from 'server/core/ItemPool'
import { requestAction } from 'web/api/action'
import { withContentPolicyFilter } from 'web/content-policy'
import { buildServerFilterGroups } from '../ListingBar/filter-data'
import type { QueryView } from '../QueryViews/query-view-data'
import { buildRankedMangaFilters, buildQueryViewExclusion } from '../RankQuery/query'
import {
  buildFeaturedAuthorFilters,
  buildWantReadFilters,
  HOME_WANT_READ_SORT_VALUES,
} from './home-filters'
import type {
  HomeWantReadLevel,
  HomeWantReadSort,
  HomeWantReadType,
} from './home-preferences'

export type HomeShelfState = {
  items: Item[]
  loading: boolean
  error: unknown
}

export type HomeCustomShelfState = HomeShelfState & {
  view: QueryView
}

const loading_state = (): HomeShelfState => ({
  items: [],
  loading: true,
  error: null,
})

async function loadListing(
  filter_groups: FilterGroup[],
  sort_by: ItemIndexedField,
  desc: boolean,
  limit: number,
): Promise<Item[]> {
  const raw_items = await requestAction('listingItemAdvanced', {
    filter_groups,
    sort_by,
    desc,
    limit,
  })
  return parseRawItems(raw_items as unknown as Item_raw[])
}

export function useHomeShelves({
  views,
  want_read_sort,
  want_read_level,
  want_read_type,
  refresh_key = 0,
  content_filter,
}: {
  views: QueryView[]
  want_read_sort: HomeWantReadSort
  want_read_level: HomeWantReadLevel | null
  want_read_type: HomeWantReadType
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [want_read, setWantRead] = useState<HomeShelfState>(loading_state)
  const [featured, setFeatured] = useState<HomeShelfState>(loading_state)
  const [custom, setCustom] = useState<HomeCustomShelfState[]>([])

  useEffect(() => {
    let active = true
    const sorting = HOME_WANT_READ_SORT_VALUES[want_read_sort]
    setWantRead(prev => ({ ...prev, loading: true, error: null }))
    loadListing(
      withContentPolicyFilter(
        buildWantReadFilters(want_read_level, want_read_type),
        content_filter,
      ),
      sorting.sort_by,
      sorting.desc,
      30,
    ).then(items => {
      if (active) {
        setWantRead({ items, loading: false, error: null })
      }
    }).catch(error => {
      if (active) {
        setWantRead(prev => ({ ...prev, loading: false, error }))
      }
    })
    return () => {
      active = false
    }
  }, [content_filter, want_read_level, want_read_sort, want_read_type, refresh_key])

  useEffect(() => {
    let active = true
    setFeatured(loading_state)
    ;(async () => {
      const author_tag = await requestAction(
        'getTagIfNoexistsWillCreateIt',
        'type/author',
      )
      const authors = await loadListing(
        buildFeaturedAuthorFilters(author_tag.id),
        'release_date',
        false,
        500,
      )
      if (authors.length === 0) {
        return []
      }
      return loadListing(
        withContentPolicyFilter(
          buildRankedMangaFilters(authors.map(author => author.title)),
          content_filter,
        ),
        'release_date',
        false,
        200,
      )
    })().then(items => {
      if (active) {
        setFeatured({ items, loading: false, error: null })
      }
    }).catch(error => {
      if (active) {
        setFeatured({ items: [], loading: false, error })
      }
    })
    return () => {
      active = false
    }
  }, [content_filter, refresh_key])

  useEffect(() => {
    let active = true
    const initial = views.map(view => ({
      view,
      items: [],
      loading: true,
      error: null,
    }))
    setCustom(initial)

    for (const view of views) {
      const filter_groups = [
        ...buildServerFilterGroups(
          view.listing.value_table,
          view.listing.client_filter_rules,
        ),
        buildQueryViewExclusion(),
      ]
      void loadListing(
        withContentPolicyFilter(filter_groups, content_filter),
        view.listing.sort_by,
        view.listing.desc,
        30,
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
    want_read,
    featured,
    custom,
  }
}
