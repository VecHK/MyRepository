import { useEffect, useState } from 'react'

import { parseRawItems } from '../../../shared/item'
import type { Item, Item_raw } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import { VIEWED_AT } from '../../../shared/attributes'
import { requestAction } from 'web/api/action'
import { withContentPolicyFilter } from 'web/content-policy'
import type { HomeShelfState } from '../Home/useHomeShelves'
import { getHomeDateRange, type HomePeriod } from '../Home/home-date-range'
import { HOME_WANT_READ_SORT_VALUES } from '../Home/home-filters'
import type {
  HomeWantReadLevel,
  HomeWantReadSort,
  HomeWantReadType,
  HomeWantReadView,
} from '../Home/home-preferences'
import {
  buildViewedMagazineFilters,
  buildViewedSpineFilters,
  buildViewedWantReadFilters,
} from './viewed-filters'

const PAGE_SIZE = 200

function loading_state(): HomeShelfState {
  return { items: [], loading: true, error: null }
}

async function loadAllViewedItems(filter_groups: FilterGroup[]): Promise<Item[]> {
  const items: Item[] = []
  let after_id

  while (true) {
    const raw_items = await requestAction('listingItemAdvanced', {
      sort_by: { kind: 'attribute', name: VIEWED_AT },
      after_id,
      desc: true,
      limit: PAGE_SIZE,
      filter_groups,
    })
    const page = parseRawItems(raw_items as unknown as Item_raw[])
    items.push(...page)
    if (page.length < PAGE_SIZE) {
      break
    }
    after_id = page[page.length - 1].id
  }

  return items
}

async function loadWantReadItems(
  filter_groups: FilterGroup[],
  sort_by: 'update_date' | 'release_date' | 'create_date',
  desc: boolean,
): Promise<Item[]> {
  const raw_items = await requestAction('listingItemAdvanced', {
    filter_groups,
    sort_by,
    desc,
    limit: 30,
  })
  return parseRawItems(raw_items as unknown as Item_raw[])
}

export function useViewedShelves({
  period,
  want_read_sort,
  want_read_level,
  want_read_type,
  want_read_view,
  refresh_key = 0,
  content_filter,
}: {
  period: HomePeriod
  want_read_sort: HomeWantReadSort
  want_read_level: HomeWantReadLevel | null
  want_read_type: HomeWantReadType
  want_read_view: HomeWantReadView
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [want_read, setWantRead] = useState<HomeShelfState>(loading_state)
  const [magazine, setMagazine] = useState<HomeShelfState>(loading_state)
  const [spine, setSpine] = useState<HomeShelfState>(loading_state)

  useEffect(() => {
    let active = true
    const sorting = HOME_WANT_READ_SORT_VALUES[want_read_sort]
    setWantRead(prev => ({ ...prev, loading: true, error: null }))
    loadWantReadItems(
      withContentPolicyFilter(
        buildViewedWantReadFilters(want_read_level, want_read_type, want_read_view),
        content_filter,
      ),
      sorting.sort_by,
      sorting.desc,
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
  }, [content_filter, want_read_level, want_read_sort, want_read_type, want_read_view, refresh_key])

  useEffect(() => {
    let active = true
    const range = getHomeDateRange(period)
    setMagazine(prev => ({ ...prev, loading: true, error: null }))
    setSpine(prev => ({ ...prev, loading: true, error: null }))

    Promise.all([
      loadAllViewedItems(withContentPolicyFilter(
        buildViewedMagazineFilters(range),
        content_filter,
      )),
      loadAllViewedItems(withContentPolicyFilter(
        buildViewedSpineFilters(range),
        content_filter,
      )),
    ]).then(([magazine_items, spine_items]) => {
      if (!active) {
        return
      }
      setMagazine({ items: magazine_items, loading: false, error: null })
      setSpine({ items: spine_items, loading: false, error: null })
    }).catch(error => {
      if (!active) {
        return
      }
      setMagazine(prev => ({ ...prev, loading: false, error }))
      setSpine(prev => ({ ...prev, loading: false, error }))
    })

    return () => {
      active = false
    }
  }, [content_filter, period, refresh_key])

  return { want_read, magazine, spine }
}
