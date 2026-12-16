import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import type { Item } from 'server/core/Item'
import type { FilterGroup } from 'server/core/ItemPool'
import BookshelfRow from '../Bookshelf/BookshelfRow'
import FlyingBook from '../Bookshelf/FlyingBook'
import HomeRackShelf from '../Home/HomeRackShelf'
import HomeShelf from '../Home/HomeShelf'
import { LibraryTagContext } from '../Library/shared/LibraryTagContext'
import { useLibraryTagInfo } from '../Library/shared/useLibraryTagInfo'
import type { CoverClickEvent } from '../Library/types'
import {
  HOME_PERIODS,
  isHomePeriod,
  type HomePeriod,
} from '../Home/home-date-range'
import {
  loadHomePreferences,
  saveHomePreferences,
} from '../Home/home-preferences'
import { useViewedShelves } from './useViewedShelves'
import '../Home/index.scss'
import './index.scss'

const PERIOD_LABELS: Record<HomePeriod, string> = {
  week: '一周',
  month: '一个月',
  quarter: '3个月',
  year: '一年',
  all: '全部',
}

export default function ViewedView({
  onOpenItem,
  onSetupBookTexture,
  refresh_key = 0,
  content_filter,
}: {
  onOpenItem: (item: Item, event: CoverClickEvent) => void
  onSetupBookTexture: (item: Item) => void
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const [initial_preferences] = useState(loadHomePreferences)
  const [period, setPeriod] = useState<HomePeriod>(initial_preferences.period)
  const [flying_book, setFlyingBook] = useState<{
    item: Item
    event: CoverClickEvent
  } | null>(null)
  const tag_info = useLibraryTagInfo()
  const { magazine, spine } = useViewedShelves({
    period,
    refresh_key,
    content_filter,
  })

  useEffect(() => {
    saveHomePreferences({
      period,
      want_read_sort: initial_preferences.want_read_sort,
      want_read_level: initial_preferences.want_read_level,
      want_read_type: initial_preferences.want_read_type,
    })
  }, [
    initial_preferences.want_read_level,
    initial_preferences.want_read_sort,
    initial_preferences.want_read_type,
    period,
  ])

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view viewed-view">
        <header className="viewed-header">
          <div>
            <h1>已读</h1>
            <p>has_multi_original / status/Viewed / 按更新时间范围展示</p>
          </div>
          <select
            aria-label="时间范围"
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
        </header>

        <HomeRackShelf
          title="杂志架"
          state={magazine}
          onOpen={onOpenItem}
          hide_header
        />

        <HomeShelf
          title="书脊书架"
          state={spine}
          hide_header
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
