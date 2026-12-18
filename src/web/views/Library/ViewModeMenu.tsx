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

  useEffect(() => {
    if (!open) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      if (!root_ref.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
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
        onClick={() => setOpen(value => !value)}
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
