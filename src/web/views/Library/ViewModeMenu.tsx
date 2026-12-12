import { useEffect, useRef, useState } from 'react'

import type { LibraryViewId } from './display'

export default function ViewModeMenu({
  views,
  active_id,
  on_change,
}: {
  views: ReadonlyArray<{ id: LibraryViewId, label: string }>
  active_id: LibraryViewId
  on_change: (view_id: LibraryViewId) => void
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
        onClick={() => setOpen(value => !value)}
      >
        <span className="library-view-mode-dots">•••</span>
        <span className="library-view-mode-chevron">⌄</span>
      </button>

      {
        open && (
          <div className="library-view-menu" role="menu">
            {views.map(view => (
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
                {view.label}
              </button>
            ))}
          </div>
        )
      }
    </div>
  )
}
