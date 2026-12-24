import { useEffect, useState } from 'react'

import { parseRawItems } from '../../../shared/item'
import type { Item, Item_raw } from '../../../shared/item'
import type { FilterGroup, ItemIndexedField } from '../../../shared/filter'
import { requestAction } from 'web/api/action'
import { withContentPolicyFilter } from 'web/content-policy'
import { buildServerFilterGroups } from '../ListingBar/filter-data'
import type { QueryView } from '../QueryViews/query-view-data'
import { buildRankedMangaFilters, buildQueryViewExclusion } from '../RankQuery/query'
import { buildFeaturedAuthorFilters } from './home-filters'

export type HomeShelfState = {
  items: Item[]
  loading: boolean
  error: unknown
}

export type HomeCustomShelfState = HomeShelfState & {
  view: QueryView
}

const FEATURED_AUTHOR_LIMIT = 500
const FEATURED_ITEM_LIMIT = 200
const CUSTOM_SHELF_ITEM_LIMIT = 30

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
  refresh_key = 0,
  content_filter,
}: {
  views: QueryView[]
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [featured, setFeatured] = useState<HomeShelfState>(loading_state)
  const [custom, setCustom] = useState<HomeCustomShelfState[]>([])

  useEffect(() => {
    let active = true
    setFeatured(prev => prev.items.length ? prev : loading_state())
    ;(async () => {
      const author_tag = await requestAction(
        'getTagIfNoexistsWillCreateIt',
        'type/author',
      )
      const authors = await loadListing(
        buildFeaturedAuthorFilters(author_tag.id),
        'release_date',
        false,
        FEATURED_AUTHOR_LIMIT,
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
        FEATURED_ITEM_LIMIT,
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
      void loadListing(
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
    featured,
    custom,
  }
}
