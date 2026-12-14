import { useEffect, useState } from 'react'

import { parseRawItems } from 'server/core/Item'
import type { Item, Item_raw } from 'server/core/Item'
import type { FilterGroup, ItemIndexedField } from 'server/core/ItemPool'
import { requestAction } from 'web/api/action'
import { buildServerFilterGroups } from '../ListingBar/filter-data'
import type { QueryView } from '../QueryViews/query-view-data'
import { buildRankedMangaFilters, buildQueryViewExclusion } from '../RankQuery/query'
import {
  buildDoujinshiFilters,
  buildFeaturedAuthorFilters,
  buildWantReadFilters,
  HOME_WANT_READ_SORT_VALUES,
} from './home-filters'
import type { HomeWantReadSort } from './home-preferences'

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
  refresh_key = 0,
}: {
  views: QueryView[]
  want_read_sort: HomeWantReadSort
  refresh_key?: number
}) {
  const [want_read, setWantRead] = useState<HomeShelfState>(loading_state)
  const [featured, setFeatured] = useState<HomeShelfState>(loading_state)
  const [doujinshi, setDoujinshi] = useState<HomeShelfState>(loading_state)
  const [custom, setCustom] = useState<HomeCustomShelfState[]>([])

  useEffect(() => {
    let active = true
    const sorting = HOME_WANT_READ_SORT_VALUES[want_read_sort]
    setWantRead(prev => ({ ...prev, loading: true, error: null }))
    loadListing(
      buildWantReadFilters(),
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
  }, [want_read_sort, refresh_key])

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
        buildRankedMangaFilters(authors.map(author => author.title)),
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
  }, [refresh_key])

  useEffect(() => {
    let active = true
    setDoujinshi(prev => ({ ...prev, loading: true, error: null }))
    loadListing(
      buildDoujinshiFilters(),
      'update_date',
      true,
      50,
    ).then(items => {
      if (active) {
        setDoujinshi({ items, loading: false, error: null })
      }
    }).catch(error => {
      if (active) {
        setDoujinshi(prev => ({ ...prev, loading: false, error }))
      }
    })
    return () => {
      active = false
    }
  }, [refresh_key])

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
        filter_groups,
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
  }, [views, refresh_key])

  return {
    want_read,
    featured,
    doujinshi,
    custom,
  }
}
