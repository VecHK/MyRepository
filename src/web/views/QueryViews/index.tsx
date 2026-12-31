import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { DndContext, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import type { ItemID } from '../../../shared/item'
import { SidebarMenu } from '../../workspace/SplitMenu'
import { menuClickPoint, useContextMenuTrigger, type MenuAnchor, type MenuPoint } from '../../components/Menu'
import {
  buildComponentPlaygroundPath,
  buildPreferencesPath,
  buildQueryViewPath,
} from '../../app-routes'
import SidebarChevronIcon from '../../components/SidebarChevronIcon'
import ItemDeleteConfirmPopover from '../Library/shared/ItemDeleteConfirmPopover'
import { TextInputPopover } from '../Library/shared/ItemRenamePopover'
import type { FrameQuery } from '../RankQuery/query'
import NavIcon, { type NavIconName } from './NavIcon'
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
  preferences_active?: boolean
  on_select_preferences: () => void
  component_playground_active?: boolean
  on_select_component_playground?: () => void
  on_add_view: (name: string) => void | Promise<void>
  on_delete_view: (view: QueryView) => void | Promise<void>
  on_move_view: (sourceId: ItemID, targetId: ItemID) => void
}

function SortableQuery({ id, children }: { id: ItemID; children: ReactNode }) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      className={`sortable-query${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform && { ...transform, x: 0 }), transition }}
      onMouseDown={event => {
        if (!(event.target as Element).closest('button')) listeners?.onMouseDown(event)
      }}
      onTouchStart={event => {
        if (!(event.target as Element).closest('button')) listeners?.onTouchStart(event)
      }}
    >
      {children}
    </div>
  )
}

function QueryViewRow({
  path,
  name,
  icon,
  active,
  deletable,
  confirming_delete = false,
  on_select,
  on_delete,
}: {
  path: string
  name: string
  icon?: NavIconName
  active: boolean
  deletable: boolean
  confirming_delete?: boolean
  on_select: () => void
  on_delete?: (point: MenuPoint) => void
}) {
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const contextMenu = useContextMenuTrigger(setMenu, !deletable)

  const row_class_name = [
    'query-view-row',
    active ? 'active' : '',
    confirming_delete ? 'is-confirming-delete' : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      className={row_class_name}
      data-nav-icon={icon}
      {...contextMenu}
      role="button"
      tabIndex={0}
      aria-current={active ? 'page' : undefined}
      onClick={on_select}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          on_select()
        }
      }}
    >
      {icon !== undefined && <NavIcon name={icon} />}
      <span className="query-view-name">{name}</span>
      {menu && <SidebarMenu path={path} anchor={menu} open={on_select} close={() => setMenu(null)} />}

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
              on_delete(menuClickPoint(event))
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
  preferences_active = false,
  on_select_preferences,
  component_playground_active = false,
  on_select_component_playground,
  on_add_view,
  on_delete_view,
  on_move_view,
}: Props) {
  const can_delete = views.length >= 2
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )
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
          icon="home"
          active={active_query.kind === 'home'}
          deletable={false}
          on_select={on_select_home}
        />
        <QueryViewRow
          name="阅读角"
          path="/reading-corner"
          icon="manga"
          active={active_query.kind === 'viewed'}
          deletable={false}
          on_select={on_select_viewed}
        />
        <QueryViewRow
          name="依作者Rank查询"
          path="/rank"
          icon="rank"
          active={active_query.kind === 'rank'}
          deletable={false}
          on_select={on_select_rank}
        />
        <QueryViewRow
          name="标签管理"
          path="/tags"
          icon="tags"
          active={active_query.kind === 'tags'}
          deletable={false}
          on_select={on_select_tags}
        />
        <QueryViewRow
          name="批量转换"
          path="/bulk-transform"
          icon="bulk_transform"
          active={active_query.kind === 'bulk_transform'}
          deletable={false}
          on_select={on_select_bulk_transform}
        />
        <QueryViewRow
          name="导入"
          path="/import"
          icon="import"
          active={active_query.kind === 'import'}
          deletable={false}
          on_select={on_select_import}
        />
        {import.meta.env.DEV && on_select_component_playground !== undefined && (
          <QueryViewRow
            name="组件展台"
            path={buildComponentPlaygroundPath()}
            icon="component_playground"
            active={component_playground_active}
            deletable={false}
            on_select={on_select_component_playground}
          />
        )}
        <QueryViewRow
          name="偏好设置"
          path={buildPreferencesPath()}
          icon="preferences"
          active={preferences_active}
          deletable={false}
          on_select={on_select_preferences}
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
            <DndContext
              sensors={sensors}
              collisionDetection={pointerWithin}
              onDragEnd={({ active, over }) => {
                if (over && active.id !== over.id) on_move_view(active.id as ItemID, over.id as ItemID)
              }}
            >
              <SortableContext items={views} strategy={verticalListSortingStrategy} disabled={loading || views.length < 2}>
                {views.map(view => (
                  <SortableQuery key={view.id} id={view.id}>
                    <QueryViewRow
                      name={view.name}
                      path={buildQueryViewPath(view.id)}
                      active={active_query.kind === 'listing' && active_view_id === view.id}
                      deletable={can_delete}
                      confirming_delete={pending_delete?.view.id === view.id}
                      on_select={() => on_select_view(view.id)}
                      on_delete={point => {
                        setAdding(false)
                        setPendingDelete({ view, point })
                      }}
                    />
                  </SortableQuery>
                ))}
              </SortableContext>
            </DndContext>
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
