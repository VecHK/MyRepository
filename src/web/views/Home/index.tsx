import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import type { Item } from 'server/core/Item'
import type { QueryView } from '../QueryViews/query-view-data'
import BookshelfRow from '../Bookshelf/BookshelfRow'
import FlyingBook from '../Bookshelf/FlyingBook'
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
import HomeRackShelf from './HomeRackShelf'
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
  onSetupBookTexture,
  refresh_key = 0,
}: {
  query_views: QueryView[]
  onOpenItem: (item: Item, event: CoverClickEvent) => void
  onSetupBookTexture: (item: Item) => void
  refresh_key?: number
}) {
  const initial_preferences = loadHomePreferences()
  const [period, setPeriod] = useState<HomePeriod>(initial_preferences.period)
  const [want_read_sort, setWantReadSort] = useState<HomeWantReadSort>(
    initial_preferences.want_read_sort,
  )
  const [flying_book, setFlyingBook] = useState<{
    item: Item
    event: CoverClickEvent
  } | null>(null)
  const tag_info = useLibraryTagInfo()
  const {
    want_read,
    featured,
    bookshelf,
    doujinshi,
    custom,
  } = useHomeShelves({
    views: query_views,
    period,
    want_read_sort,
    refresh_key,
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
        <HomeShelf
          title="已读项"
          subtitle="当前周期内 status/Viewed 的 type/manga 漫画（不含 archived）"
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
          state={bookshelf}
          onOpen={onOpenItem}
          scroll_class="bookshelf-scroll"
          shelf_board
          render_items={items => (
            <BookshelfRow
              items={items}
              flying_item_id={flying_book?.item.id ?? null}
              onFlyOpen={(item, event) => {
                setFlyingBook({ item, event })
              }}
              onSetupTexture={onSetupBookTexture}
            />
          )}
        />

        <HomeRackShelf
          state={doujinshi}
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
      {
        flying_book !== null && createPortal(
          <FlyingBook
            item={flying_book.item}
            event={flying_book.event}
            onClose={() => {
              setFlyingBook(null)
            }}
            onOpen={(item, event) => {
              setFlyingBook(null)
              onOpenItem(item, event)
            }}
          />,
          document.body,
        )
      }
    </LibraryTagContext.Provider>
  )
}
