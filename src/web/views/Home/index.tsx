import { useEffect, useState } from 'react'

import type { Item } from 'server/core/Item'
import type { FilterGroup } from 'server/core/ItemPool'
import type { QueryView } from '../QueryViews/query-view-data'
import { LibraryTagContext } from '../Library/shared/LibraryTagContext'
import { useLibraryTagInfo } from '../Library/shared/useLibraryTagInfo'
import type { CoverClickEvent } from '../Library/types'
import {
  HOME_WANT_READ_SORT_LABELS,
  HOME_WANT_READ_SORT_VALUES,
} from './home-filters'
import {
  HOME_WANT_READ_SORTS,
  loadHomePreferences,
  saveHomePreferences,
  type HomeWantReadSort,
} from './home-preferences'
import HomeShelf from './HomeShelf'
import HomeServerStatus from './HomeServerStatus'
import { useHomeShelves } from './useHomeShelves'
import './index.scss'

export default function HomeView({
  query_views,
  onOpenItem,
  refresh_key = 0,
  content_filter,
}: {
  query_views: QueryView[]
  onOpenItem: (item: Item, event: CoverClickEvent) => void
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [initial_preferences] = useState(loadHomePreferences)
  const [want_read_sort, setWantReadSort] = useState<HomeWantReadSort>(
    initial_preferences.want_read_sort,
  )
  const tag_info = useLibraryTagInfo()
  const {
    want_read,
    featured,
    custom,
  } = useHomeShelves({
    views: query_views,
    want_read_sort,
    refresh_key,
    content_filter,
  })

  useEffect(() => {
    saveHomePreferences({
      period: initial_preferences.period,
      want_read_sort,
    })
  }, [initial_preferences.period, want_read_sort])

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view">
        <HomeServerStatus />

        <HomeShelf
          title="打算阅读"
          subtitle="unread / will read / reading / must read / need read"
          controls={
            <select
              value={want_read_sort}
              onChange={event => {
                const value = event.target.value as HomeWantReadSort
                if (HOME_WANT_READ_SORTS.includes(value)) {
                  setWantReadSort(value)
                }
              }}
            >
              {HOME_WANT_READ_SORTS.map(value => (
                <option key={value} value={value}>
                  {HOME_WANT_READ_SORT_LABELS[value]}
                </option>
              ))}
            </select>
          }
          state={want_read}
          onOpen={onOpenItem}
        />

        <HomeShelf
          title="精选"
          subtitle="依作者 Rank 精选，按发布时间从早到晚"
          state={featured}
          onOpen={onOpenItem}
        />

        {custom.map(shelf => (
          <HomeShelf
            key={shelf.view.id}
            title={shelf.view.name}
            subtitle="自定义栏目"
            state={shelf}
            onOpen={onOpenItem}
          />
        ))}
      </main>
    </LibraryTagContext.Provider>
  )
}
