import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import type { Item } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import MenuSelect from '../../components/Menu/MenuSelect'
import BookshelfRow from '../Bookshelf/BookshelfRow'
import FlyingBook from '../Bookshelf/FlyingBook'
import HomeRackShelf from '../Home/HomeRackShelf'
import HomeShelf from '../Home/HomeShelf'
import { LibraryTagContext } from '../Library/shared/LibraryTagContext'
import { useLibraryTagInfo } from '../Library/shared/useLibraryTagInfo'
import type { CoverClickEvent } from '../Library/types'
import { HOME_PERIODS, type HomePeriod } from '../Home/home-date-range'
import { HOME_WANT_READ_SORT_LABELS } from '../Home/home-filters'
import {
  HOME_WANT_READ_LEVELS,
  HOME_WANT_READ_SORTS,
  HOME_WANT_READ_TYPES,
  HOME_WANT_READ_TYPE_LABELS,
  loadHomePreferences,
  saveHomePreferences,
  type HomeWantReadLevel,
  type HomeWantReadSort,
  type HomeWantReadType,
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

const sortOptions = HOME_WANT_READ_SORTS.map(value => ({ value, label: HOME_WANT_READ_SORT_LABELS[value] }))
const levelOptions = [
  { value: null, label: '全部' },
  ...HOME_WANT_READ_LEVELS.map(value => ({ value, label: String(value) })),
]
const typeOptions = HOME_WANT_READ_TYPES.map(value => ({ value, label: HOME_WANT_READ_TYPE_LABELS[value] }))
const periodOptions = HOME_PERIODS.map(value => ({ value, label: PERIOD_LABELS[value] }))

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
  const [want_read_sort, setWantReadSort] = useState<HomeWantReadSort>(
    initial_preferences.want_read_sort,
  )
  const [want_read_level, setWantReadLevel] = useState<HomeWantReadLevel | null>(
    initial_preferences.want_read_level,
  )
  const [want_read_type, setWantReadType] = useState<HomeWantReadType>(
    initial_preferences.want_read_type,
  )
  const [flying_book, setFlyingBook] = useState<{
    item: Item
    event: CoverClickEvent
  } | null>(null)
  const tag_info = useLibraryTagInfo()
  const { want_read, magazine, spine } = useViewedShelves({
    period,
    want_read_sort,
    want_read_level,
    want_read_type,
    refresh_key,
    content_filter,
  })

  useEffect(() => {
    saveHomePreferences({
      period,
      want_read_sort,
      want_read_level,
      want_read_type,
    })
  }, [
    period,
    want_read_level,
    want_read_sort,
    want_read_type,
  ])

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view viewed-view">
        <header className="viewed-header">
          <div>
            <h1>待读&已读</h1>
            <p>待读：tbr/*；已读：status/Viewed</p>
          </div>
        </header>

        <HomeShelf
          title="待读"
          subtitle="tbr/* 且非 status/Viewed 的项目"
          controls={
            <>
              <label className="home-want-read-sort">
                排序：
                <MenuSelect label="排序" value={want_read_sort} options={sortOptions} onChange={setWantReadSort} />
              </label>
              <label className="home-want-read-level">
                tbr权重：
                <MenuSelect label="tbr权重" value={want_read_level} options={levelOptions} onChange={setWantReadLevel} />
              </label>
              <label className="home-want-read-type">
                类型：
                <MenuSelect label="类型" value={want_read_type} options={typeOptions} onChange={setWantReadType} />
              </label>
            </>
          }
          state={want_read}
          onOpen={onOpenItem}
        />

        <header className="viewed-read-header">
          <div>
            <h2>已读</h2>
            <p>has_children / status/Viewed / 按更新时间范围展示</p>
          </div>
          <MenuSelect label="时间范围" value={period} options={periodOptions} onChange={setPeriod} align="end" />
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
            onEditCover={item => {
              setFlyingBook(null)
              onSetupBookTexture(item)
            }}
          />,
          document.body,
        )
      }
    </LibraryTagContext.Provider>
  )
}
