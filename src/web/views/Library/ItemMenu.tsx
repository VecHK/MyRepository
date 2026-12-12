import { useEffect, useRef } from 'react'

export default function ItemMenu({
  download_label,
  on_download,
  on_rename,
  on_close,
}: {
  download_label: string | null
  on_download: () => void
  on_rename: () => void
  on_close: () => void
}) {
  const menu_ref = useRef<HTMLDivElement>(null)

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

  return (
    <div
      className="library-item-menu"
      ref={menu_ref}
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
    </div>
  )
}
