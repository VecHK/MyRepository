import type { RefObject } from 'react'
import type { PageDirection } from 'web/utils/page-direction'
import type { ReaderMode } from './types'
import {
  INK_COLOR_OPTIONS,
  PAGE_BACKGROUND_OPTIONS,
  type InkColorTheme,
  type PageBackgroundTheme,
} from './reader-color'
import {
  PAGE_TURN_EFFECT_OPTIONS,
  type PageTurnEffect,
} from './page-turn'


type Props = {
  visible: boolean
  toolbar_ref: RefObject<HTMLDivElement>
  mode: ReaderMode
  current_page: number
  total_pages: number
  offset_page_enabled: boolean
  offset_page_available: boolean
  single_page_mode: boolean
  direction: PageDirection | null
  direction_saving: boolean
  page_background: PageBackgroundTheme
  ink_color: InkColorTheme
  page_turn_effect: PageTurnEffect
  on_mode_change: (mode: ReaderMode) => void
  on_toggle_single_page: () => void
  on_toggle_offset_page: () => void
  on_direction_change: (direction: PageDirection) => void
  on_page_background_change: (value: PageBackgroundTheme) => void
  on_ink_color_change: (value: InkColorTheme) => void
  on_page_turn_effect_change: (value: PageTurnEffect) => void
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
  direction,
  direction_saving,
  page_background,
  ink_color,
  page_turn_effect,
  on_mode_change,
  on_toggle_single_page,
  on_toggle_offset_page,
  on_direction_change,
  on_page_background_change,
  on_ink_color_change,
  on_page_turn_effect_change,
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

      <label className="manga-color-switch">
        <span>白底配色</span>
        <select
          value={page_background}
          onChange={event => {
            const value = event.target.value
            const option = PAGE_BACKGROUND_OPTIONS.find(
              current => current.value === value,
            )
            if (option !== undefined) {
              on_page_background_change(option.value)
            }
          }}
        >
          {PAGE_BACKGROUND_OPTIONS.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <label className="manga-color-switch">
        <span>墨水颜色</span>
        <select
          value={ink_color}
          onChange={event => {
            const value = event.target.value
            const option = INK_COLOR_OPTIONS.find(
              current => current.value === value,
            )
            if (option !== undefined) {
              on_ink_color_change(option.value)
            }
          }}
        >
          {INK_COLOR_OPTIONS.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      {mode === 'page' && (
        <label className="manga-effect-switch">
          <span>翻页动效</span>
          <select
            value={page_turn_effect}
            onChange={event => {
              const value = event.target.value
              const option = PAGE_TURN_EFFECT_OPTIONS.find(
                current => current.value === value,
              )
              if (option !== undefined) {
                on_page_turn_effect_change(option.value)
              }
            }}
          >
            {PAGE_TURN_EFFECT_OPTIONS.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {direction !== null && (
        <label className="manga-direction-switch">
          <span>翻页方向</span>
          <select
            value={direction}
            disabled={direction_saving}
            onChange={event => {
              const next = event.target.value
              if (next === 'rtl' || next === 'ltr') {
                on_direction_change(next)
              }
            }}
          >
            <option value="rtl">RTL</option>
            <option value="ltr">LTR</option>
          </select>
        </label>
      )}

      <button
        type="button"
        className="manga-exit"
        onClick={on_exit}
      >退出</button>
    </div>
  )
}
