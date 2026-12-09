import type { RefObject } from 'react'

export type ReaderMode = 'scroll' | 'page'

type Props = {
  visible: boolean
  toolbar_ref: RefObject<HTMLDivElement>
  mode: ReaderMode
  current_page: number
  total_pages: number
  offset_page_enabled: boolean
  offset_page_available: boolean
  single_page_mode: boolean
  on_mode_change: (mode: ReaderMode) => void
  on_toggle_single_page: () => void
  on_toggle_offset_page: () => void
  on_exit: () => void
}

export default function MangaUiLayout({
  visible,
  toolbar_ref,
  mode,
  current_page,
  total_pages,
  offset_page_enabled,
  offset_page_available,
  single_page_mode,
  on_mode_change,
  on_toggle_single_page,
  on_toggle_offset_page,
  on_exit,
}: Props) {
  return (
    <div
      ref={toolbar_ref}
      className={`manga-ui-layout ${visible ? '' : 'is-hidden'}`}
      aria-hidden={!visible}
      onPointerDown={event => event.stopPropagation()}
      onPointerUp={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
    >
      <span className="manga-progress">
        {current_page}/{total_pages}
      </span>

      <div className="manga-mode-switch">
        <button
          type="button"
          className={mode === 'scroll' ? 'active' : ''}
          aria-pressed={mode === 'scroll'}
          onClick={() => on_mode_change('scroll')}
        >滚动</button>
        <button
          type="button"
          className={mode === 'page' ? 'active' : ''}
          aria-pressed={mode === 'page'}
          onClick={() => on_mode_change('page')}
        >翻页</button>
      </div>

      {
        mode === 'page' && (
          <button
            type="button"
            className={`manga-single-page ${single_page_mode ? 'active' : ''}`}
            aria-pressed={single_page_mode}
            title="单页显示"
            onClick={on_toggle_single_page}
          >单页</button>
        )
      }

      {
        mode === 'page' && !single_page_mode && (
          <button
            type="button"
            className={`manga-offset-page ${offset_page_enabled ? 'active' : ''}`}
            aria-pressed={offset_page_enabled}
            disabled={!offset_page_available}
            onClick={on_toggle_offset_page}
          >偏移页</button>
        )
      }

      <button
        type="button"
        className="manga-exit"
        onClick={on_exit}
      >退出</button>
    </div>
  )
}
