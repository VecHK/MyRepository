import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import { formatItemDate } from './display'
import { computeMenuPosition } from './shared/menu-position'

type ItemDates = {
  release_date: Date | null
  create_date: Date
  update_date: Date
}

export default function ItemMenu({
  anchor_ref,
  download_label,
  dates,
  on_download,
  on_rename,
  on_close,
}: {
  anchor_ref: RefObject<HTMLElement>
  download_label: string | null
  dates?: ItemDates
  on_download: () => void
  on_rename: () => void
  on_close: () => void
}) {
  const menu_ref = useRef<HTMLDivElement>(null)
  const [menu_style, setMenuStyle] = useState<CSSProperties>({
    position: 'absolute',
    top: 0,
    left: 0,
    visibility: 'hidden',
  })
  const portal_container = (
    anchor_ref.current?.closest('.items-view') ??
    document.body
  ) as HTMLElement

  useLayoutEffect(() => {
    const anchor = anchor_ref.current
    const menu = menu_ref.current
    if (anchor === null || menu === null) {
      return
    }

    const container = portal_container
    if (container === null) {
      return
    }

    function update_position() {
      if (anchor === null || menu === null) {
        return
      }
      const container_rect = container.getBoundingClientRect()
      const position = computeMenuPosition({
        trigger: anchor.getBoundingClientRect(),
        menu: menu.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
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
  }, [anchor_ref, portal_container])

  useEffect(() => {
    function on_pointer_down(event: PointerEvent) {
      if (!menu_ref.current?.contains(event.target as Node)) {
        on_close()
      }
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        on_close()
      }
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [on_close])

  return createPortal(
    <div
      className="library-item-menu"
      ref={menu_ref}
      style={menu_style}
      role="menu"
      onPointerDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      {
        download_label !== null && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              on_close()
              on_download()
            }}
          >{download_label}</button>
        )
      }
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          on_close()
          on_rename()
        }}
      >重新命名…</button>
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
    </div>,
    portal_container,
  )
}
