import { useEffect, useRef, useState } from 'react'

import type { LibraryViewId } from './display'
import type { LibraryViewDefinition } from './view-registry'

export default function ViewModeMenu({
  views,
  active_id,
  on_change,
  menu_align = 'end',
}: {
  views: ReadonlyArray<LibraryViewDefinition>
  active_id: LibraryViewId
  on_change: (view_id: LibraryViewId) => void
  menu_align?: 'start' | 'end'
}) {
  const root_ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const pressed_item_ref = useRef<HTMLElement | null>(null)
  const pointer_was_open_ref = useRef(false)

  useEffect(() => {
    if (!open) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      if (event.button === 0) {
        const target = event.target instanceof Element
          ? event.target.closest<HTMLElement>('[role="menuitemradio"]')
          : null
        pressed_item_ref.current = (
          target !== null && root_ref.current?.contains(target)
            ? target
            : null
        )
      }
      if (!root_ref.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function on_pointer_up(event: PointerEvent) {
      if (event.button !== 0) {
        return
      }
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[role="menuitemradio"]')
        : null
      if (target === null || !root_ref.current?.contains(target)) {
        pressed_item_ref.current = null
        return
      }
      const pressed_item = pressed_item_ref.current
      pressed_item_ref.current = null
      if (pressed_item === target) {
        return
      }
      target.click()
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    window.addEventListener('pointerup', on_pointer_up, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      window.removeEventListener('pointerup', on_pointer_up, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [open])

  const active_view = views.find(view => view.id === active_id) ?? views[0]
  const ActiveIcon = active_view.Icon

  function select_view(view_id: LibraryViewId) {
    on_change(view_id)
    setOpen(false)
  }

  return (
    <div className="library-view-mode" ref={root_ref}>
      <button
        type="button"
        className="library-view-mode-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`当前视图：${active_view.label}，切换视图`}
        onPointerDown={event => {
          if (event.button !== 0) {
            return
          }
          pointer_was_open_ref.current = open
          pressed_item_ref.current = null
          if (!open) {
            setOpen(true)
          }
        }}
        onClick={event => {
          if (event.detail === 0) {
            setOpen(value => !value)
            return
          }
          if (pointer_was_open_ref.current) {
            setOpen(false)
          }
        }}
      >
        <ActiveIcon className="library-view-mode-icon" />
      </button>

      {
        open && (
          <div
            className={`library-view-menu library-view-menu-align-${menu_align}`}
            role="menu"
          >
            {views.map(view => {
              const Icon = view.Icon
              return (
                <button
                  key={view.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active_id === view.id}
                  onClick={() => select_view(view.id)}
                >
                  <span className="library-view-check">
                    {active_id === view.id ? '✓' : ''}
                  </span>
                  <Icon className="library-view-menu-icon" />
                  {view.label}
                </button>
              )
            })}
          </div>
        )
      }
    </div>
  )
}
