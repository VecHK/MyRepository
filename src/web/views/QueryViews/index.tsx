import { useRef, type PointerEvent as ReactPointerEvent } from 'react'

import type { ItemID } from '../../../shared/item'
import type { FrameQuery } from '../RankQuery/query'
import type { QueryView } from './query-view-data'
import './index.scss'

type Props = {
  views: QueryView[]
  active_query: FrameQuery
  active_view_id: ItemID | null
  loading: boolean
  on_select_view: (view_id: ItemID) => void
  on_select_home: () => void
  on_select_viewed: () => void
  on_select_rank: () => void
  on_select_tags: () => void
  on_select_bulk_transform: () => void
  on_select_import: () => void
  on_add_view: () => void
  on_delete_view: (view: QueryView) => void
}

const LONG_PRESS_DELAY = 600
const CLICK_SUPPRESSION_MS = 800
const TOUCH_MOVE_TOLERANCE_PX = 10

function QueryViewRow({
  name,
  active,
  deletable,
  on_select,
  on_delete,
}: {
  name: string
  active: boolean
  deletable: boolean
  on_select: () => void
  on_delete?: () => void
}) {
  const long_press_timer_ref = useRef<number | null>(null)
  const touch_start_ref = useRef<{ x: number, y: number } | null>(null)
  const suppress_click_ref = useRef(false)

  function clearLongPress() {
    if (long_press_timer_ref.current !== null) {
      window.clearTimeout(long_press_timer_ref.current)
      long_press_timer_ref.current = null
    }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!deletable || on_delete === undefined || event.pointerType !== 'touch') {
      return
    }
    touch_start_ref.current = {
      x: event.clientX,
      y: event.clientY,
    }
    long_press_timer_ref.current = window.setTimeout(() => {
      long_press_timer_ref.current = null
      suppress_click_ref.current = true
      window.setTimeout(() => {
        suppress_click_ref.current = false
      }, CLICK_SUPPRESSION_MS)
      on_delete()
    }, LONG_PRESS_DELAY)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const start = touch_start_ref.current
    if (start === null) {
      return
    }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TOUCH_MOVE_TOLERANCE_PX) {
      clearLongPress()
      touch_start_ref.current = null
    }
  }

  function onPointerUp() {
    clearLongPress()
    touch_start_ref.current = null
  }

  function onPointerCancel() {
    clearLongPress()
    touch_start_ref.current = null
  }

  function onClick() {
    if (suppress_click_ref.current) {
      suppress_click_ref.current = false
      return
    }
    on_select()
  }

  return (
    <div
      className={`query-view-row ${active ? 'active' : ''}`}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          on_select()
        }
      }}
    >
      <span className="query-view-name">{name}</span>

      {
        deletable && on_delete !== undefined && (
          <button
            type="button"
            className="query-view-close"
            aria-label={`删除查询 ${name}`}
            onPointerDown={event => event.stopPropagation()}
            onPointerUp={event => event.stopPropagation()}
            onKeyDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              on_delete()
            }}
          >×</button>
        )
      }
    </div>
  )
}

export default function QueryViews({
  views,
  active_query,
  active_view_id,
  loading,
  on_select_view,
  on_select_home,
  on_select_viewed,
  on_select_rank,
  on_select_tags,
  on_select_bulk_transform,
  on_select_import,
  on_add_view,
  on_delete_view,
}: Props) {
  const can_delete = views.length >= 2

  return (
    <aside className="query-views">
      <div className="query-views-section">
        <QueryViewRow
          name="主页"
          active={active_query.kind === 'home'}
          deletable={false}
          on_select={on_select_home}
        />
        <QueryViewRow
          name="待读&已读"
          active={active_query.kind === 'viewed'}
          deletable={false}
          on_select={on_select_viewed}
        />
        <QueryViewRow
          name="依作者Rank查询"
          active={active_query.kind === 'rank'}
          deletable={false}
          on_select={on_select_rank}
        />
        <QueryViewRow
          name="标签管理"
          active={active_query.kind === 'tags'}
          deletable={false}
          on_select={on_select_tags}
        />
        <QueryViewRow
          name="批量转换"
          active={active_query.kind === 'bulk_transform'}
          deletable={false}
          on_select={on_select_bulk_transform}
        />
        <QueryViewRow
          name="导入"
          active={active_query.kind === 'import'}
          deletable={false}
          on_select={on_select_import}
        />
      </div>

      <div className="query-views-section">
        <div className="query-views-header">一般查询</div>
        {views.map(view => (
          <QueryViewRow
            key={view.id}
            name={view.name}
            active={
              active_query.kind === 'listing' &&
              active_view_id === view.id
            }
            deletable={can_delete}
            on_select={() => on_select_view(view.id)}
            on_delete={() => on_delete_view(view)}
          />
        ))}
        <button
          type="button"
          className="query-view-add"
          disabled={loading}
          onClick={on_add_view}
        >+ 创建查询</button>
      </div>
    </aside>
  )
}
