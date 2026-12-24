import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import type { ItemID, ItemRole } from '../../../shared/item'
import type { Tag, TagID } from '../../../shared/tag'

import { formatItemDate, formatItemDateTime } from './display'
import type { MenuPoint } from './types'
import { isMenuDragGesture, MENU_PRESS_DRAG_MOVE_PX } from '../../utils/menu-press'
import { computeMenuPosition } from './shared/menu-position'
import QuickTagMenu from './QuickTagMenu'
import { ItemSplits } from '../../workspace/SplitMenu'

const RIGHT_MOUSE_BUTTON = 2

type ItemDates = {
  release_date: Date | null
  create_date: Date
  update_date: Date
}

export default function ItemMenu({
  anchor_ref,
  point = null,
  item_role,
  gallery,
  item_id,
  item_title,
  has_children,
  download_label = null,
  dates,
  quick_tags = [],
  item_tags = [],
  has_related_tags,
  on_new_document,
  on_new_directory,
  on_open,
  on_open_related_items,
  on_browse_children,
  on_toggle_tag,
  on_download,
  on_rename,
  on_setup_book_texture,
  on_mark_readed,
  on_view_raw_data,
  on_delete,
  on_close,
  variant = 'popup',
}: {
  anchor_ref?: RefObject<HTMLElement>
  point?: MenuPoint | null
  item_role?: ItemRole
  gallery?: boolean
  item_id: ItemID
  item_title: string
  has_children: boolean
  download_label?: string | null
  dates?: ItemDates
  quick_tags?: Tag[]
  item_tags?: TagID[]
  has_related_tags?: boolean
  on_new_document?: () => void
  on_new_directory?: (point: MenuPoint) => void
  on_open: () => void
  on_open_related_items?: () => void
  on_browse_children?: () => void
  on_toggle_tag?: (tag: Tag) => void | Promise<void>
  on_download?: (point: MenuPoint) => void
  on_rename: (point: MenuPoint) => void
  on_setup_book_texture?: () => void
  on_mark_readed?: () => void
  on_view_raw_data?: () => void
  on_delete: (point: MenuPoint, message: string) => void
  on_close?: () => void
  variant?: 'popup' | 'sidebar'
}) {
  const is_document = item_role === 'doc' || item_role === 'dir'
  const menu_ref = useRef<HTMLDivElement>(null)
  const pointer_started_in_menu_ref = useRef(false)
  const pressed_action_ref = useRef<HTMLElement | null>(null)
  const pointer_type_ref = useRef<string>('mouse')
  const last_pointer_point_ref = useRef<MenuPoint | null>(null)
  const menu_opened_at_ref = useRef(Date.now())
  const previous_point_ref = useRef(point)
  if (previous_point_ref.current !== point) {
    previous_point_ref.current = point
    menu_opened_at_ref.current = Date.now()
  }
  const [menu_style, setMenuStyle] = useState<CSSProperties>({
    position: 'absolute',
    top: 0,
    left: 0,
    visibility: 'hidden',
  })
  const portal_container = (
    anchor_ref?.current?.closest('.items-view') ??
    document.body
  ) as HTMLElement

  useLayoutEffect(() => {
    if (variant === 'sidebar') {
      return
    }
    const anchor = anchor_ref?.current
    const menu = menu_ref.current
    if (menu === null) {
      return
    }

    const container = portal_container
    if (container === null) {
      return
    }

    function update_position() {
      if (menu === null) {
        return
      }
      const trigger = point === null
        ? anchor?.getBoundingClientRect()
        : {
            top: point.y,
            bottom: point.y,
            left: point.x,
            right: point.x,
            width: 0,
            height: 0,
          }
      if (trigger === undefined) {
        return
      }
      const container_rect = container.getBoundingClientRect()
      const pane = container.closest('.workspace-pane')?.getBoundingClientRect()
      const left = Math.max(0, pane?.left ?? 0)
      const right = Math.min(window.innerWidth, pane?.right ?? window.innerWidth)
      const top = Math.max(0, pane?.top ?? 0)
      const position = computeMenuPosition({
        trigger: {
          width: trigger.width, height: trigger.height,
          left: trigger.left - left, right: trigger.right - left,
          top: trigger.top - top, bottom: trigger.bottom - top,
        },
        menu: menu.getBoundingClientRect(),
        viewport: {
          width: right - left,
          height: window.innerHeight - top,
        },
        align: point === null ? 'end' : 'start',
        gap: point === null ? 4 : 0,
      })
      setMenuStyle({
        position: 'absolute',
        top: top + position.top - container_rect.top + container.scrollTop,
        left: left + position.left - container_rect.left + container.scrollLeft,
        visibility: 'visible',
      })
    }

    update_position()
    window.addEventListener('resize', update_position)

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_position)
      observer.observe(menu)
    }

    return () => {
      window.removeEventListener('resize', update_position)
      observer?.disconnect()
    }
  }, [anchor_ref, point, portal_container, variant])

  useLayoutEffect(() => {
    if (point === null) {
      return
    }
    const menu_point = point
    function cleanup() {
      window.removeEventListener('pointerup', on_pointer_up, true)
      window.removeEventListener('pointercancel', on_pointer_cancel, true)
    }

    function on_pointer_up(event: PointerEvent) {
      if (event.button !== RIGHT_MOUSE_BUTTON) {
        return
      }
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const action = target?.closest(
        '.library-item-menu button',
      ) as HTMLButtonElement | null
      if (action !== null && menu_ref.current?.contains(action)) {
        last_pointer_point_ref.current = { x: event.clientX, y: event.clientY }
        action.click()
      } else if (isMenuDragGesture(
        menu_opened_at_ref.current,
        Math.hypot(
          event.clientX - menu_point.x,
          event.clientY - menu_point.y,
        ) > MENU_PRESS_DRAG_MOVE_PX,
      )) {
        on_close?.()
      }
      cleanup()
    }

    function on_pointer_cancel() {
      cleanup()
    }

    window.addEventListener('pointerup', on_pointer_up, true)
    window.addEventListener('pointercancel', on_pointer_cancel, true)
    return cleanup
  }, [on_close, point])

  useEffect(() => {
    if (variant === 'sidebar') {
      return
    }
    function menu_action_from(target: EventTarget | null): HTMLElement | null {
      if (!(target instanceof Element)) {
        return null
      }
      const action = target.closest<HTMLElement>('.library-item-menu button')
      return action !== null && menu_ref.current?.contains(action)
        ? action
        : null
    }
    function on_pointer_down(event: PointerEvent) {
      if (event.button !== 0) {
        return
      }
      const target = event.target
      const in_menu = menu_ref.current?.contains(target as Node) ?? false
      pointer_started_in_menu_ref.current = in_menu
      pressed_action_ref.current = in_menu
        ? menu_action_from(target)
        : null
    }
    function on_pointer_up(event: PointerEvent) {
      if (event.button !== 0) {
        return
      }
      const action = menu_action_from(event.target)
      if (action !== null) {
        last_pointer_point_ref.current = { x: event.clientX, y: event.clientY }
        const pressed_action = pressed_action_ref.current
        pressed_action_ref.current = null
        pointer_started_in_menu_ref.current = false
        if (pressed_action !== action) {
          action.click()
        }
        return
      }
      const started_in_menu = pointer_started_in_menu_ref.current
      pressed_action_ref.current = null
      pointer_started_in_menu_ref.current = false
      if (started_in_menu) {
        on_close?.()
      }
    }
    window.addEventListener('pointerdown', on_pointer_down, true)
    window.addEventListener('pointerup', on_pointer_up, true)
    return () => {
      window.removeEventListener('pointerdown', on_pointer_down, true)
      window.removeEventListener('pointerup', on_pointer_up, true)
    }
  }, [on_close, variant])

  useEffect(() => {
    function on_pointer_down(event: PointerEvent) {
      pointer_type_ref.current = event.pointerType
      const target = event.target as Node
      // 触控不能在这里立刻关闭：pointerup/click 会命中刚被菜单露出的标签浮层。
      // 等 click 完成后再关闭，项目自身的点击处理可以换成新项目的菜单。
      if (event.pointerType === 'touch') {
        return
      }
      if (!menu_ref.current?.contains(target)) {
        on_close?.()
      }
    }
    function on_click(event: MouseEvent) {
      if (pointer_type_ref.current !== 'touch') {
        return
      }
      const target = event.target as Node
      if (!menu_ref.current?.contains(target)) {
        on_close?.()
      }
    }
    function on_pointer_cancel(event: PointerEvent) {
      if (event.pointerType === 'touch') {
        on_close?.()
      }
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        on_close?.()
      }
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('click', on_click, true)
    document.addEventListener('pointercancel', on_pointer_cancel, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      document.removeEventListener('click', on_click, true)
      document.removeEventListener('pointercancel', on_pointer_cancel, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [on_close])

  const quick_tag_menu = on_toggle_tag && (
    <QuickTagMenu
      quick_tags={quick_tags}
      item_tags={item_tags}
      on_toggle_tag={on_toggle_tag}
    />
  )

  const format_date = variant === 'sidebar' ? formatItemDateTime : formatItemDate

  function get_action_click_point(event: ReactMouseEvent<HTMLButtonElement>): MenuPoint {
    if (event.detail !== 0 && (event.clientX !== 0 || event.clientY !== 0)) {
      return { x: event.clientX, y: event.clientY }
    }
    const last_pointer_point = last_pointer_point_ref.current
    if (last_pointer_point !== null) {
      return last_pointer_point
    }
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }
  }

  const dates_content = dates === undefined
    ? null
    : (
      <div className="library-item-menu-dates">
        <div
          className="library-item-menu-date"
          title={dates.release_date?.toISOString()}
        >
          <span>发布时间</span>
          <span>{format_date(dates.release_date)}</span>
        </div>
        <div
          className="library-item-menu-date"
          title={dates.create_date.toISOString()}
        >
          <span>创建时间</span>
          <span>{format_date(dates.create_date)}</span>
        </div>
        <div
          className="library-item-menu-date"
          title={dates.update_date.toISOString()}
        >
          <span>更新时间</span>
          <span>{format_date(dates.update_date)}</span>
        </div>
      </div>
    )

  const menu_content = (
    <>
      {variant !== 'sidebar' && quick_tag_menu}
      {variant !== 'sidebar' && quick_tags.length > 0 && (
        <hr className="library-item-menu-divider" />
      )}
      {variant === 'sidebar' && dates_content}
      {variant === 'sidebar' && dates !== undefined && (
        <hr className="library-item-menu-divider" />
      )}
      <div className="library-item-menu-actions" role="group" aria-label="项目操作">
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close?.()
          on_open()
        }}
      >打开</button>
      <ItemSplits id={item_id} role={item_role} gallery={gallery} related={has_related_tags} close={on_close} />
      {on_new_document && (
        <button type="button" role="menuitem" onClick={() => {
          on_close?.()
          on_new_document()
        }}>新建文档</button>
      )}
      {on_new_directory && (
        <button type="button" role="menuitem" onClick={event => {
          const point = get_action_click_point(event)
          on_close?.()
          on_new_directory(point)
        }}>新建目录…</button>
      )}
      {has_children && !is_document && on_browse_children && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            on_close?.()
            on_browse_children()
          }}
        >浏览子Item</button>
      )}
      {has_related_tags && on_open_related_items && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            on_close?.()
            on_open_related_items()
          }}
        >查看关联项……</button>
      )}
      {
        download_label !== null && on_download && (
          <button
            type="button"
            role="menuitem"
            onClick={event => {
              const point = get_action_click_point(event)
              on_close?.()
              on_download(point)
            }}
          >{download_label}</button>
        )
      }
      <button
        type="button"
        role="menuitem"
        onClick={event => {
          const point = get_action_click_point(event)
          on_close?.()
          on_rename(point)
        }}
      >重新命名…</button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close?.()
          void navigator.clipboard
            ?.writeText(String(item_id))
            .catch(() => undefined)
        }}
      >复制itemID=({item_id})</button>
      {!is_document && on_setup_book_texture && (
        <button type="button" role="menuitem" onClick={() => {
          on_close?.()
          on_setup_book_texture()
        }}>设定图书贴图</button>
      )}
      {!is_document && on_mark_readed && (
        <button type="button" role="menuitem" onClick={() => {
          on_close?.()
          on_mark_readed()
        }}>标记为已读</button>
      )}
      {on_view_raw_data && (
        <button type="button" role="menuitem" onClick={() => {
          on_close?.()
          on_view_raw_data()
        }}>查看原始数据</button>
      )}
      <button
        type="button"
        role="menuitem"
        className="library-item-menu-delete"
        onClick={event => {
          const message = has_children
            ? `你确定要删除「${item_title}」吗？这个 item 含有子项目，删除会同时删除所有子项目。`
            : `你确定要删除「${item_title}」吗？`
          const point = get_action_click_point(event)
          on_close?.()
          on_delete(point, message)
        }}
      >删除</button>
      </div>
      {variant !== 'sidebar' && dates !== undefined && (
        <hr className="library-item-menu-divider" />
      )}
      {variant !== 'sidebar' && dates_content}
      {variant === 'sidebar' && quick_tags.length > 0 && (
        <hr className="library-item-menu-divider" />
      )}
      {variant === 'sidebar' && quick_tag_menu}
    </>
  )

  if (variant === 'sidebar') {
    return (
      <div
        className="library-item-menu coverflow-sidebar-menu"
        ref={menu_ref}
        role="menu"
        aria-label="当前项目操作"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => {
          event.preventDefault()
          event.stopPropagation()
        }}
      >
        {menu_content}
      </div>
    )
  }

  return createPortal(
    <>
      <div
        className="library-item-menu library-item-menu--popup"
        ref={menu_ref}
        style={menu_style}
        role="menu"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => {
          event.preventDefault()
          event.stopPropagation()
        }}
      >
        {menu_content}
      </div>
    </>,
    portal_container,
  )
}
