import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { ItemID } from '../../../shared/item'
import { SidebarMenu } from '../../workspace/SplitMenu'
import { buildQueryViewPath } from '../../app-routes'
import SidebarChevronIcon from '../../components/SidebarChevronIcon'
import ItemDeleteConfirmPopover from '../Library/shared/ItemDeleteConfirmPopover'
import { TextInputPopover } from '../Library/shared/ItemRenamePopover'
import type { MenuPoint } from '../Library/types'
import type { FrameQuery } from '../RankQuery/query'
import type { QueryView } from './query-view-data'
import './index.scss'

type Props = {
  views: QueryView[]
  active_query: FrameQuery
  active_view_id: ItemID | null
  loading: boolean
  collapsed?: boolean
  on_toggle_collapsed?: () => void
  on_select_view: (view_id: ItemID) => void
  on_select_home: () => void
  on_select_viewed: () => void
  on_select_rank: () => void
  on_select_tags: () => void
  on_select_bulk_transform: () => void
  on_select_import: () => void
  on_add_view: (name: string) => void | Promise<void>
  on_delete_view: (view: QueryView) => void | Promise<void>
}

const LONG_PRESS_DELAY = 600
const CLICK_SUPPRESSION_MS = 800
const TOUCH_MOVE_TOLERANCE_PX = 10

function get_button_click_point(event: ReactMouseEvent<HTMLButtonElement>): MenuPoint {
  if (event.detail !== 0 && (event.clientX !== 0 || event.clientY !== 0)) {
    return { x: event.clientX, y: event.clientY }
  }
  const rect = event.currentTarget.getBoundingClientRect()
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  }
}

function QueryViewRow({
  path,
  name,
  active,
  deletable,
  confirming_delete = false,
  on_select,
  on_delete,
}: {
  path: string
  name: string
  active: boolean
  deletable: boolean
  confirming_delete?: boolean
  on_select: () => void
  on_delete?: (point: MenuPoint) => void
}) {
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const long_press_timer_ref = useRef<number | null>(null)
  const touch_start_ref = useRef<{ x: number, y: number } | null>(null)
  const touch_last_ref = useRef<{ x: number, y: number } | null>(null)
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
    const point = {
      x: event.clientX,
      y: event.clientY,
    }
    touch_start_ref.current = point
    touch_last_ref.current = point
    long_press_timer_ref.current = window.setTimeout(() => {
      long_press_timer_ref.current = null
      const trigger_point = touch_last_ref.current ?? point
      touch_start_ref.current = null
      touch_last_ref.current = null
      suppress_click_ref.current = true
      window.setTimeout(() => {
        suppress_click_ref.current = false
      }, CLICK_SUPPRESSION_MS)
      on_delete(trigger_point)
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
      touch_last_ref.current = null
      return
    }
    touch_last_ref.current = {
      x: event.clientX,
      y: event.clientY,
    }
  }

  function onPointerUp() {
    clearLongPress()
    touch_start_ref.current = null
    touch_last_ref.current = null
  }

  function onPointerCancel() {
    clearLongPress()
    touch_start_ref.current = null
    touch_last_ref.current = null
  }

  function onClick() {
    if (suppress_click_ref.current) {
      suppress_click_ref.current = false
      return
    }
    on_select()
  }

  const row_class_name = [
    'query-view-row',
    active ? 'active' : '',
    confirming_delete ? 'is-confirming-delete' : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      className={row_class_name}
      onContextMenu={event => {
        event.preventDefault()
        setMenu({ x: event.clientX, y: event.clientY })
      }}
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
      {menu && <SidebarMenu path={path} point={menu} open={on_select} close={() => setMenu(null)} />}

      {
        deletable && on_delete !== undefined && (
          <button
            type="button"
            className="query-view-close"
            aria-label={`删除查询 ${name}`}
            aria-haspopup="dialog"
            aria-expanded={confirming_delete}
            onPointerDown={event => event.stopPropagation()}
            onPointerUp={event => event.stopPropagation()}
            onKeyDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              on_delete(get_button_click_point(event))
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
  collapsed = false,
  on_toggle_collapsed,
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
  const add_button_ref = useRef<HTMLButtonElement>(null)
  const [adding, setAdding] = useState(false)
  const [pending_delete, setPendingDelete] = useState<{
    view: QueryView
    point: MenuPoint
  } | null>(null)

  useEffect(() => {
    if (loading || collapsed) {
      setAdding(false)
      setPendingDelete(null)
    }
  }, [collapsed, loading])

  useEffect(() => {
    if (
      pending_delete !== null &&
      (!can_delete || !views.some(item => item.id === pending_delete.view.id))
    ) {
      setPendingDelete(null)
    }
  }, [can_delete, pending_delete, views])

  return (
    <aside className="query-views">
      <div className="query-views-section">
        <QueryViewRow
          name="主页"
          path="/home"
          active={active_query.kind === 'home'}
          deletable={false}
          on_select={on_select_home}
        />
        <QueryViewRow
          name="待读&已读"
          path="/viewed"
          active={active_query.kind === 'viewed'}
          deletable={false}
          on_select={on_select_viewed}
        />
        <QueryViewRow
          name="依作者Rank查询"
          path="/rank"
          active={active_query.kind === 'rank'}
          deletable={false}
          on_select={on_select_rank}
        />
        <QueryViewRow
          name="标签管理"
          path="/tags"
          active={active_query.kind === 'tags'}
          deletable={false}
          on_select={on_select_tags}
        />
        <QueryViewRow
          name="批量转换"
          path="/bulk-transform"
          active={active_query.kind === 'bulk_transform'}
          deletable={false}
          on_select={on_select_bulk_transform}
        />
        <QueryViewRow
          name="导入"
          path="/import"
          active={active_query.kind === 'import'}
          deletable={false}
          on_select={on_select_import}
        />
      </div>

      <div className="query-views-section">
        <button
          type="button"
          className="query-views-header query-views-section-toggle"
          aria-expanded={!collapsed}
          onClick={() => {
            if (!collapsed) {
              setAdding(false)
              setPendingDelete(null)
            }
            on_toggle_collapsed?.()
          }}
        >
          <span className="query-views-section-chevron" aria-hidden="true">
            <SidebarChevronIcon expanded={!collapsed} />
          </span>
          <span>一般查询</span>
        </button>
        {!collapsed && (
          <>
            {views.map(view => (
              <QueryViewRow
                key={view.id}
                name={view.name}
                path={buildQueryViewPath(view.id)}
                active={
                  active_query.kind === 'listing' &&
                  active_view_id === view.id
                }
                deletable={can_delete}
                confirming_delete={pending_delete?.view.id === view.id}
                on_select={() => on_select_view(view.id)}
                on_delete={point => {
                  setAdding(false)
                  setPendingDelete({ view, point })
                }}
              />
            ))}
            <button
              ref={add_button_ref}
              type="button"
              className="query-view-add"
              aria-haspopup="dialog"
              aria-expanded={adding}
              disabled={loading}
              onClick={() => {
                setPendingDelete(null)
                setAdding(current => !current)
              }}
            >+ 创建查询</button>
            {adding && (
              <TextInputPopover
                anchor={{ kind: 'element', ref: add_button_ref }}
                preferred_side="bottom"
                gap={6}
                placeholder="请输入查询名称"
                dialog_label="创建查询"
                input_label="查询名称"
                confirm_label="确认创建查询"
                cancel_label="取消创建查询"
                on_cancel={() => setAdding(false)}
                on_submit={name => {
                  setAdding(false)
                  void on_add_view(name)
                }}
              />
            )}
            {pending_delete !== null && (
              <ItemDeleteConfirmPopover
                point={pending_delete.point}
                message={`确定删除查询「${pending_delete.view.name}」吗？`}
                on_cancel={() => setPendingDelete(null)}
                on_confirm={() => {
                  const target = pending_delete.view
                  setPendingDelete(null)
                  void on_delete_view(target)
                }}
              />
            )}
          </>
        )}
      </div>
    </aside>
  )
}
