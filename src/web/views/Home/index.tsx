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
  HOME_WANT_READ_LEVELS,
  HOME_WANT_READ_SORTS,
  HOME_WANT_READ_TYPES,
  HOME_WANT_READ_TYPE_LABELS,
  isHomeWantReadLevel,
  isHomeWantReadType,
  loadHomePreferences,
  saveHomePreferences,
  type HomeWantReadLevel,
  type HomeWantReadSort,
  type HomeWantReadType,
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
  const [want_read_level, setWantReadLevel] = useState<HomeWantReadLevel | null>(
    initial_preferences.want_read_level,
  )
  const [want_read_type, setWantReadType] = useState<HomeWantReadType>(
    initial_preferences.want_read_type,
  )
  const tag_info = useLibraryTagInfo()
  const {
    want_read,
    featured,
    custom,
  } = useHomeShelves({
    views: query_views,
    want_read_sort,
    want_read_level,
    want_read_type,
    refresh_key,
    content_filter,
  })

  useEffect(() => {
    saveHomePreferences({
      period: initial_preferences.period,
      want_read_sort,
      want_read_level,
      want_read_type,
    })
  }, [initial_preferences.period, want_read_level, want_read_sort, want_read_type])

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view">
        <HomeServerStatus />

        <HomeShelf
          title="打算阅读"
          subtitle="tbr/* 且非 status/Viewed 的项目"
          controls={
            <>
              <label className="home-want-read-sort">
                排序：
                <select
                  aria-label="排序"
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
              </label>
              <label className="home-want-read-level">
                tbr权重：
                <select
                  aria-label="tbr权重"
                  value={want_read_level === null ? 'all' : String(want_read_level)}
                  onChange={event => {
                    const value = event.target.value
                    if (value === 'all') {
                      setWantReadLevel(null)
                      return
                    }
                    const level = Number(value)
                    if (isHomeWantReadLevel(level)) {
                      setWantReadLevel(level)
                    }
                  }}
                >
                  <option value="all">全部</option>
                  {HOME_WANT_READ_LEVELS.map(level => (
                    <option key={level} value={level}>{level}</option>
                  ))}
                </select>
              </label>
              <label className="home-want-read-type">
                类型：
                <select
                  aria-label="类型"
                  value={want_read_type}
                  onChange={event => {
                    const value = event.target.value
                    if (isHomeWantReadType(value)) {
                      setWantReadType(value)
                    }
                  }}
                >
                  {HOME_WANT_READ_TYPES.map(value => (
                    <option key={value} value={value}>
                      {HOME_WANT_READ_TYPE_LABELS[value]}
                    </option>
                  ))}
                </select>
              </label>
            </>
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
