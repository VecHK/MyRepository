import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import type { ItemID } from 'server/core/Item'
import type { Tag, TagID } from 'server/core/Tag'

import { formatItemDate } from './display'
import type { MenuPoint } from './types'
import { computeMenuPosition } from './shared/menu-position'
import QuickTagMenu from './QuickTagMenu'
import TagAssignPopover from './TagAssignPopover'

type ItemDates = {
  release_date: Date | null
  create_date: Date
  update_date: Date
}

export default function ItemMenu({
  anchor_ref,
  point = null,
  item_id,
  item_title,
  has_children,
  download_label,
  dates,
  quick_tags,
  item_tags,
  has_related_tags,
  on_open_related_items,
  on_toggle_tag,
  on_download,
  on_rename,
  on_setup_book_texture,
  on_mark_readed,
  on_rebuild_thumb,
  on_delete,
  on_close,
  variant = 'popup',
}: {
  anchor_ref?: RefObject<HTMLElement>
  point?: MenuPoint | null
  item_id: ItemID
  item_title: string
  has_children: boolean
  download_label: string | null
  dates?: ItemDates
  quick_tags: Tag[]
  item_tags: TagID[]
  has_related_tags: boolean
  on_open_related_items: () => void
  on_toggle_tag: (tag: Tag) => void | Promise<void>
  on_download: () => void
  on_rename: () => void
  on_setup_book_texture: () => void
  on_mark_readed: () => void
  on_rebuild_thumb: () => void
  on_delete: () => void
  on_close?: () => void
  variant?: 'popup' | 'sidebar'
}) {
  const menu_ref = useRef<HTMLDivElement>(null)
  const tag_picker_ref = useRef<HTMLDivElement>(null)
  const tag_picker_anchor_ref = useRef<HTMLButtonElement>(null)
  const [tag_picker_open, setTagPickerOpen] = useState(false)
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
      const position = computeMenuPosition({
        trigger,
        menu: menu.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        align: point === null ? 'end' : 'start',
        gap: point === null ? 4 : 0,
      })
      setMenuStyle({
        position: 'absolute',
        top: position.top - container_rect.top + container.scrollTop,
        left: position.left - container_rect.left + container.scrollLeft,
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

    function cleanup() {
      window.removeEventListener('pointerup', on_pointer_up, true)
      window.removeEventListener('pointercancel', on_pointer_cancel, true)
    }

    function on_pointer_up(event: PointerEvent) {
      if (event.button !== 2) {
        return
      }
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const action = target?.closest(
        '.library-item-menu button',
      ) as HTMLButtonElement | null
      if (action !== null && menu_ref.current?.contains(action)) {
        action.click()
      }
      cleanup()
    }

    function on_pointer_cancel() {
      cleanup()
    }

    window.addEventListener('pointerup', on_pointer_up, true)
    window.addEventListener('pointercancel', on_pointer_cancel, true)
    return cleanup
  }, [point])

  useEffect(() => {
    function on_pointer_down(event: PointerEvent) {
      const target = event.target as Node
      if (tag_picker_ref.current?.contains(target)) {
        return
      }
      if (!menu_ref.current?.contains(target)) {
        setTagPickerOpen(false)
        on_close?.()
      }
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      if (tag_picker_open) {
        event.preventDefault()
        setTagPickerOpen(false)
        tag_picker_anchor_ref.current?.focus()
        return
      }
      on_close?.()
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [on_close, tag_picker_open])

  const menu_content = (
    <>
        <QuickTagMenu
          quick_tags={quick_tags}
          item_tags={item_tags}
          on_toggle_tag={on_toggle_tag}
          tag_picker_open={tag_picker_open}
          tag_picker_anchor_ref={tag_picker_anchor_ref}
          on_toggle_tag_picker={() => setTagPickerOpen(open => !open)}
        />
      {has_related_tags && (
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
        download_label !== null && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              on_close?.()
              on_download()
            }}
          >{download_label}</button>
        )
      }
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close?.()
          on_rename()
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
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close?.()
          on_setup_book_texture()
        }}
      >设定图书贴图</button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close?.()
          on_mark_readed()
        }}
      >标记为已读</button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close?.()
          on_rebuild_thumb()
        }}
      >重建缩略图</button>
      <button
        type="button"
        role="menuitem"
        className="library-item-menu-delete"
        onClick={() => {
          const message = has_children
            ? '这是一个含有子项目的item，删除会删掉所有的子项目，你确定吗？'
            : `确定删除「${item_title}」吗？`
          if (!window.confirm(message)) {
            return
          }
          on_close?.()
          on_delete()
        }}
      >删除</button>
      {
        dates !== undefined && (
          <div className="library-item-menu-dates">
            <div
              className="library-item-menu-date"
              title={dates.release_date?.toISOString()}
            >
              <span>发布时间</span>
              <span>{formatItemDate(dates.release_date)}</span>
            </div>
            <div
              className="library-item-menu-date"
              title={dates.create_date.toISOString()}
            >
              <span>创建时间</span>
              <span>{formatItemDate(dates.create_date)}</span>
            </div>
            <div
              className="library-item-menu-date"
              title={dates.update_date.toISOString()}
            >
              <span>更新时间</span>
              <span>{formatItemDate(dates.update_date)}</span>
            </div>
          </div>
        )
      }
    </>
  )

  const tag_picker_node = tag_picker_open && (
    <TagAssignPopover
      anchor_ref={tag_picker_anchor_ref}
      panel_ref={tag_picker_ref}
      item_title={item_title}
      item_tags={item_tags}
      on_toggle_tag={on_toggle_tag}
    />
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
        {tag_picker_node}
      </div>
    )
  }

  return createPortal(
    <>
      <div
        className="library-item-menu"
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
      {tag_picker_node}
    </>,
    portal_container,
  )
}
