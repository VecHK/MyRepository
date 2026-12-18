import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'

import type { Tag } from 'server/core/Tag'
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
  TAG_FILTER_OPERATORS,
  TAG_FILTER_QUANTIFIERS,
  getTagFilterSettings,
  type ClientFilterValue,
  type TagFilterOperator,
  type TagFilterQuantifier,
} from './filter-data'

const QUANTIFIER_LABELS: Record<TagFilterQuantifier, string> = {
  any: '任意',
  none: '无',
  every: '全部',
}

const OPERATOR_LABELS: Record<TagFilterOperator, string> = {
  is: '是',
  is_not: '不是',
  is_empty: '为空',
  is_not_empty: '不为空',
}

const QUANTIFIER_OPTIONS = TAG_FILTER_QUANTIFIERS.map(value => ({
  value,
  label: QUANTIFIER_LABELS[value],
}))

const OPERATOR_OPTIONS = TAG_FILTER_OPERATORS.map(value => ({
  value,
  label: OPERATOR_LABELS[value],
}))

function tag_to_option(tag: Tag): TagOption {
  const color = getTagColor(tag.attributes)
  return {
    value: tag.id,
    label: tag.name,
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
  const { quantifier, operator } = getTagFilterSettings(value)
  if (operator === 'is_empty') {
    return '标签为空'
  }
  if (operator === 'is_not_empty') {
    return '标签不为空'
  }
  if (value.input.length === 0) {
    return '标签：未选择'
  }
  return `标签 ${QUANTIFIER_LABELS[quantifier]} ${OPERATOR_LABELS[operator]}：${value.input.map(option => option.label).join('、')}`
}

function describeTagFilterCondition(
  quantifier: TagFilterQuantifier,
  operator: TagFilterOperator,
): string {
  if (operator === 'is_empty') {
    return '匹配没有任何标签的项目'
  }
  if (operator === 'is_not_empty') {
    return '匹配至少有一个标签的项目'
  }
  if (quantifier === 'any') {
    return operator === 'is'
      ? '包含至少一个所选标签'
      : '不包含任何所选标签'
  }
  if (quantifier === 'every') {
    return operator === 'is'
      ? '包含所有所选标签'
      : '至少缺少一个所选标签'
  }
  return operator === 'is'
    ? '不包含任何所选标签'
    : '包含至少一个所选标签'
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
  const { quantifier, operator } = getTagFilterSettings(value)
  const is_empty_operator = operator === 'is_empty' || operator === 'is_not_empty'

  function change_settings(next: {
    quantifier?: TagFilterQuantifier
    operator?: TagFilterOperator
  }) {
    onChange({
      quantifier: next.quantifier ?? quantifier,
      operator: next.operator ?? operator,
    })
  }

  return (
    <div
      className="tag-filter-modal"
      onClick={event => event.stopPropagation()}
    >
      <div className="tag-filter-head">
        <span className="tag-filter-field">标签</span>
        <TagFilterMenu
          value={quantifier}
          options={QUANTIFIER_OPTIONS}
          aria_label="标签匹配范围"
          disabled={is_empty_operator}
          onChange={next_quantifier => change_settings({ quantifier: next_quantifier })}
        />
        <TagFilterMenu
          value={operator}
          options={OPERATOR_OPTIONS}
          aria_label="标签匹配条件"
          onChange={next_operator => change_settings({ operator: next_operator })}
        />
        <button
          type="button"
          className="tag-filter-remove"
          aria-label="移除标签筛选"
          title="移除标签筛选"
          onClick={onClickRemove}
        >移除</button>
      </div>
      <div className="tag-filter-description">
        {describeTagFilterCondition(quantifier, operator)}
      </div>
      {!is_empty_operator && (
        <TagFilterPicker
          selected_options={value.input}
          onSelectedChange={input => onChange({ input })}
        />
      )}
    </div>
  )
}
