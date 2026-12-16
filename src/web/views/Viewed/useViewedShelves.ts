import { useEffect, useState } from 'react'

import { parseRawItems } from 'server/core/Item'
import type { Item, Item_raw } from 'server/core/Item'
import type { FilterGroup } from 'server/core/ItemPool'
import { requestAction } from 'web/api/action'
import { withContentPolicyFilter } from 'web/content-policy'
import type { HomeShelfState } from '../Home/useHomeShelves'
import { getHomeDateRange, type HomePeriod } from '../Home/home-date-range'
import {
  buildViewedMagazineFilters,
  buildViewedSpineFilters,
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
      sort_by: 'update_date',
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

export function useViewedShelves({
  period,
  refresh_key = 0,
  content_filter,
}: {
  period: HomePeriod
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [magazine, setMagazine] = useState<HomeShelfState>(loading_state)
  const [spine, setSpine] = useState<HomeShelfState>(loading_state)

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

  return { magazine, spine }
}
