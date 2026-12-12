import { useEffect, useState } from 'react'

import type { Item } from 'server/core/Item'
import type { QueryView } from '../QueryViews/query-view-data'
import BookshelfRow from '../Bookshelf/BookshelfRow'
import { LibraryTagContext } from '../Library/shared/LibraryTagContext'
import { useLibraryTagInfo } from '../Library/shared/useLibraryTagInfo'
import type { CoverClickEvent } from '../Library/types'
import {
  HOME_WANT_READ_SORT_LABELS,
  HOME_WANT_READ_SORT_VALUES,
} from './home-filters'
import {
  HOME_PERIODS,
  isHomePeriod,
  type HomePeriod,
} from './home-date-range'
import {
  HOME_WANT_READ_SORTS,
  loadHomePreferences,
  saveHomePreferences,
  type HomeWantReadSort,
} from './home-preferences'
import HomeShelf from './HomeShelf'
import { useHomeShelves } from './useHomeShelves'
import './index.scss'

const PERIOD_LABELS: Record<HomePeriod, string> = {
  week: '一周',
  month: '一个月',
  year: '一年',
}

export default function HomeView({
  query_views,
  onOpenItem,
}: {
  query_views: QueryView[]
  onOpenItem: (item: Item, event: CoverClickEvent) => void
}) {
  const initial_preferences = loadHomePreferences()
  const [period, setPeriod] = useState<HomePeriod>(initial_preferences.period)
  const [want_read_sort, setWantReadSort] = useState<HomeWantReadSort>(
    initial_preferences.want_read_sort,
  )
  const tag_info = useLibraryTagInfo()
  const {
    recent,
    want_read,
    featured,
    bookshelf,
    custom,
  } = useHomeShelves({
    views: query_views,
    period,
    want_read_sort,
  })

  useEffect(() => {
    saveHomePreferences({
      period,
      want_read_sort,
    })
  }, [period, want_read_sort])

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view">
          <h1>主页</h1>

          <HomeShelf
          title="最近阅读"
          subtitle="当前周期内标记为 status/Viewed 的漫画"
          controls={
            <select
              value={period}
              onChange={event => {
                if (isHomePeriod(event.target.value)) {
                  setPeriod(event.target.value)
                }
              }}
            >
              {HOME_PERIODS.map(value => (
                <option key={value} value={value}>{PERIOD_LABELS[value]}</option>
              ))}
            </select>
          }
          state={recent}
          onOpen={onOpenItem}
        />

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

        <HomeShelf
          title="书架"
          subtitle="已设定贴图并标记为已读"
          state={bookshelf}
          onOpen={onOpenItem}
          scroll_class="bookshelf-scroll"
          render_items={items => (
            <BookshelfRow items={items} onOpen={onOpenItem} />
          )}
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
