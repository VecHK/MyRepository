import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'

import type { Tag } from '../../../shared/tag'
import TagSearchPicker from '../../components/TagSearchPicker'

import { getTagColor, QUICK_TAG_COLOR_HEX, QUICK_TAG_COLORS } from '../../../shared/quick-tags'
import {
  getTagStickerTilt,
  getTagStickerTone,
  TagStickerIcon,
  type TagStickerTone,
} from '../sidebar-tag-sticker'
import { isMenuDragGesture, MENU_PRESS_DRAG_MOVE_PX } from '../../utils/menu-press'
import type { TagOption } from '../sidebar'
import {
  LEGACY_TAG_FILTER_MEANING,
  TAG_FILTER_MEANINGS,
  getTagFilterMeaning,
  getTagFilterMeaningLabel,
  type ClientFilterValue,
  type TagFilterMeaning,
  type TagFilterMeaningChoice,
} from './filter-data'

function tag_to_option(tag: Tag): TagOption {
  const color = getTagColor(tag.attributes)
  return {
    value: tag.id,
    label: tag.title,
    color: color === null ? '#8e8e93' : QUICK_TAG_COLOR_HEX[color],
    tone: getTagStickerTone(tag),
  }
}

function get_option_tone(option: TagOption): TagStickerTone {
  if (option.tone !== undefined) {
    return option.tone
  }
  return QUICK_TAG_COLORS.find(color => QUICK_TAG_COLOR_HEX[color] === option.color) ?? 'none'
}

function TagFilterMenu<T extends string>({
  value,
  options,
  aria_label,
  disabled = false,
  onChange,
}: {
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  aria_label: string
  disabled?: boolean
  onChange(value: T): void
}) {
  const [open, setOpen] = useState(false)
  const root_ref = useRef<HTMLDivElement>(null)
  const pressed_option_ref = useRef<HTMLElement | null>(null)
  const pointer_was_open_ref = useRef(false)
  const pointer_start_ref = useRef<{
    x: number
    y: number
    started_at: number
  } | null>(null)
  const pointer_moved_ref = useRef(false)

  useEffect(() => {
    if (!open) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      if (event.button === 0) {
        pointer_was_open_ref.current = true
        pointer_start_ref.current = {
          x: event.clientX,
          y: event.clientY,
          started_at: Date.now(),
        }
        pointer_moved_ref.current = false
        const option = event.target instanceof Element
          ? event.target.closest<HTMLElement>('[role="option"]')
          : null
        pressed_option_ref.current = (
          option !== null && root_ref.current?.contains(option)
            ? option
            : null
        )
      }
      if (root_ref.current?.contains(event.target as Node)) {
        return
      }
      setOpen(false)
    }
    function on_pointer_up(event: PointerEvent) {
      if (event.button !== 0) {
        return
      }
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[role="option"]')
        : null
      if (target === null || !root_ref.current?.contains(target)) {
        pressed_option_ref.current = null
        const start = pointer_start_ref.current
        const drag = start !== null && isMenuDragGesture(
          start.started_at,
          pointer_moved_ref.current,
        )
        if (pointer_was_open_ref.current || drag) {
          setOpen(false)
        }
        pointer_start_ref.current = null
        pointer_moved_ref.current = false
        return
      }
      const pressed_option = pressed_option_ref.current
      pressed_option_ref.current = null
      pointer_start_ref.current = null
      pointer_moved_ref.current = false
      if (pressed_option === target) {
        return
      }
      target.click()
    }
    function on_pointer_move(event: PointerEvent) {
      const start = pointer_start_ref.current
      if (
        start !== null
        && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MENU_PRESS_DRAG_MOVE_PX
      ) {
        pointer_moved_ref.current = true
      }
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    window.addEventListener('pointerup', on_pointer_up, true)
    window.addEventListener('pointermove', on_pointer_move, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      window.removeEventListener('pointerup', on_pointer_up, true)
      window.removeEventListener('pointermove', on_pointer_move, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [open])

  useEffect(() => {
    if (disabled) {
      setOpen(false)
    }
  }, [disabled])

  const current = options.find(option => option.value === value) ?? options[0]

  return (
    <div className="tag-filter-menu" ref={root_ref}>
      <button
        type="button"
        className="tag-filter-menu-button"
        aria-label={aria_label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onPointerDown={event => {
          if (event.button !== 0) {
            return
          }
          pointer_was_open_ref.current = open
          pressed_option_ref.current = null
          pointer_start_ref.current = {
            x: event.clientX,
            y: event.clientY,
            started_at: Date.now(),
          }
          pointer_moved_ref.current = false
          if (!open) {
            setOpen(true)
          }
        }}
        onClick={event => {
          if (event.detail === 0) {
            setOpen(current_open => !current_open)
            return
          }
          if (pointer_was_open_ref.current) {
            setOpen(false)
          }
        }}
      >
        {current.label}
        <span className="tag-filter-menu-caret" aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div className="tag-filter-menu-popover" role="listbox" aria-label={aria_label}>
          {options.map(option => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className="tag-filter-menu-option"
              onClick={() => {
                setOpen(false)
                onChange(option.value)
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function TagFilterPicker({
  selected_options,
  onSelectedChange,
}: {
  selected_options: TagOption[]
  onSelectedChange(selected_options: TagOption[]): void
}) {
  function toggle_option(option: TagOption) {
    const selected = selected_options.some(current => current.value === option.value)
    if (selected) {
      onSelectedChange(selected_options.filter(current => current.value !== option.value))
    } else {
      onSelectedChange([...selected_options, option])
    }
  }

  return (
    <div className="tag-filter-picker">
      {selected_options.length > 0 && (
        <div className="tag-filter-selected">
          {selected_options.map(option => (
            <span
              key={option.value}
              className="sidebar-tag-sticker tag-filter-selected-chip"
              data-tone={get_option_tone(option)}
              style={{
                '--tag-tilt': `${getTagStickerTilt(option.value)}deg`,
              } as CSSProperties}
            >
              <TagStickerIcon className="sidebar-tag-sticker-icon" />
              <span className="sidebar-tag-sticker-label">{option.label}</span>
              <button
                type="button"
                className="sidebar-tag-sticker-remove"
                aria-label={`移除标签 ${option.label}`}
                onClick={() => toggle_option(option)}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                >
                  <path d="m4 4 8 8M12 4l-8 8" />
                </svg>
              </button>
            </span>
          ))}
        </div>
      )}
      <TagSearchPicker
        selected_tag_ids={selected_options.map(option => option.value)}
        on_pick={tag => toggle_option(tag_to_option(tag))}
        placeholder="请选择一个或多个标签"
        aria_label="搜索标签"
      />
    </div>
  )
}

export function describeTagFilter(value: ClientFilterValue<'has_tag'>): string {
  const meaning = getTagFilterMeaning(value)
  if (
    meaning !== 'no_tags'
    && meaning !== 'has_any_tag'
    && value.input.length === 0
  ) {
    return '标签：未选择'
  }
  return `标签：${getTagFilterMeaningLabel(meaning, value.input)}`
}

export default function TagFilterEditor({
  value,
  onChange,
  onClickRemove,
}: {
  value: ClientFilterValue<'has_tag'>
  onChange(value: Partial<ClientFilterValue<'has_tag'>>): void
  onClickRemove(): void
}) {
  const meaning = getTagFilterMeaning(value)
  const meaning_uses_tags = meaning !== 'no_tags' && meaning !== 'has_any_tag'
  const meaning_options: Array<{
    value: TagFilterMeaningChoice
    label: string
  }> = TAG_FILTER_MEANINGS.map(meaning_option => ({
    value: meaning_option,
    label: getTagFilterMeaningLabel(meaning_option, value.input),
  }))
  if (meaning === LEGACY_TAG_FILTER_MEANING) {
    meaning_options.push({
      value: meaning,
      label: getTagFilterMeaningLabel(meaning, value.input),
    })
  }

  function change_meaning(next_meaning: TagFilterMeaningChoice) {
    if (next_meaning === LEGACY_TAG_FILTER_MEANING) {
      return
    }
    onChange({
      meaning: next_meaning as TagFilterMeaning,
      quantifier: undefined,
      operator: undefined,
    })
  }

  return (
    <div
      className="tag-filter-modal"
      onClick={event => event.stopPropagation()}
    >
      <div className="tag-filter-head">
        <span className="tag-filter-field">意思：</span>
        <TagFilterMenu
          value={meaning}
          options={meaning_options}
          aria_label="标签筛选意思"
          onChange={change_meaning}
        />
        <button
          type="button"
          className="tag-filter-remove"
          aria-label="移除标签筛选"
          title="移除标签筛选"
          onClick={onClickRemove}
        >移除</button>
      </div>
      {meaning_uses_tags && (
        <TagFilterPicker
          selected_options={value.input}
          onSelectedChange={input => onChange({ input })}
        />
      )}
    </div>
  )
}
