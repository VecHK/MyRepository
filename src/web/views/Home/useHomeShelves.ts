import { useEffect, useState } from 'react'

import { parseRawItems } from 'server/core/Item'
import type { Item, Item_raw } from 'server/core/Item'
import type { FilterGroup, ItemIndexedField } from 'server/core/ItemPool'
import type { TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'
import { buildServerFilterGroups } from '../ListingBar/filter-data'
import { BOOKSHELF_TAG_NAME } from '../Bookshelf/book-texture'
import type { QueryView } from '../QueryViews/query-view-data'
import { buildRankedMangaFilters, buildQueryViewExclusion } from '../RankQuery/query'
import {
  buildFeaturedAuthorFilters,
  buildRecentReadFilters,
  buildWantReadFilters,
  HOME_WANT_READ_SORT_VALUES,
} from './home-filters'
import { getHomeDateRange, type HomePeriod } from './home-date-range'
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

let status_viewed_tag_id: TagID | null = null
let status_viewed_tag_promise: Promise<TagID> | null = null
let bookshelf_tag_id: TagID | null = null
let bookshelf_tag_promise: Promise<TagID> | null = null

async function getStatusViewedTagID(): Promise<TagID> {
  if (status_viewed_tag_id !== null) {
    return status_viewed_tag_id
  }
  if (status_viewed_tag_promise === null) {
    status_viewed_tag_promise = requestAction(
      'getTagIfNoexistsWillCreateIt',
      'status/Viewed',
    ).then(tag => {
      status_viewed_tag_id = tag.id
      status_viewed_tag_promise = null
      return tag.id
    }).catch(error => {
      status_viewed_tag_promise = null
      throw error
    })
  }
  return status_viewed_tag_promise
}

async function getBookshelfTagID(): Promise<TagID> {
  if (bookshelf_tag_id !== null) {
    return bookshelf_tag_id
  }
  if (bookshelf_tag_promise === null) {
    bookshelf_tag_promise = requestAction(
      'getTagIfNoexistsWillCreateIt',
      BOOKSHELF_TAG_NAME,
    ).then(tag => {
      bookshelf_tag_id = tag.id
      bookshelf_tag_promise = null
      return tag.id
    }).catch(error => {
      bookshelf_tag_promise = null
      throw error
    })
  }
  return bookshelf_tag_promise
}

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
  period,
  want_read_sort,
}: {
  views: QueryView[]
  period: HomePeriod
  want_read_sort: HomeWantReadSort
}) {
  const [recent, setRecent] = useState<HomeShelfState>(loading_state)
  const [want_read, setWantRead] = useState<HomeShelfState>(loading_state)
  const [featured, setFeatured] = useState<HomeShelfState>(loading_state)
  const [bookshelf, setBookshelf] = useState<HomeShelfState>(loading_state)
  const [custom, setCustom] = useState<HomeCustomShelfState[]>([])

  useEffect(() => {
    let active = true
    setRecent(prev => ({ ...prev, loading: true, error: null }))
    ;(async () => {
      const viewed_tag_id = await getStatusViewedTagID()
      return loadListing(
        buildRecentReadFilters(getHomeDateRange(period), viewed_tag_id),
        'update_date',
        true,
        30,
      )
    })().then(items => {
      if (active) {
        setRecent({ items, loading: false, error: null })
      }
    }).catch(error => {
      if (active) {
        setRecent(prev => ({ ...prev, loading: false, error }))
      }
    })
    return () => {
      active = false
    }
  }, [period])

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
  }, [want_read_sort])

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
  }, [])

  useEffect(() => {
    let active = true
    setBookshelf(prev => ({ ...prev, loading: true, error: null }))
    ;(async () => {
      const tag_id = await getBookshelfTagID()
      return loadListing(
        [
          {
            invert: false,
            logic: 'and',
            rules: [{
              name: 'has_tag',
              input: tag_id,
              logic: 'and',
              invert: false,
            }],
          },
          buildQueryViewExclusion(),
        ],
        'update_date',
        true,
        50,
      )
    })().then(items => {
      if (active) {
        setBookshelf({ items, loading: false, error: null })
      }
    }).catch(error => {
      if (active) {
        setBookshelf(prev => ({ ...prev, loading: false, error }))
      }
    })
    return () => {
      active = false
    }
  }, [views])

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
  }, [views])

  return {
    recent,
    want_read,
    featured,
    bookshelf,
    custom,
  }
}
