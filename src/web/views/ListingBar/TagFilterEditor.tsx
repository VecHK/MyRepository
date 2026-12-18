import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'

import type { Tag } from 'server/core/Tag'
import { requestAction } from 'web/api/action'

import { getTagColor, QUICK_TAG_COLOR_HEX } from '../../../shared/quick-tags'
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
  }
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

  useEffect(() => {
    if (!open) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      if (root_ref.current?.contains(event.target as Node)) {
        return
      }
      setOpen(false)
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
        onClick={() => setOpen(current_open => !current_open)}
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
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<TagOption[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    const timer = window.setTimeout(() => {
      requestAction('searchTag', query).then(tags => {
        if (active) {
          setOptions(tags.map(tag_to_option))
          setLoading(false)
        }
      }).catch(error => {
        console.error('搜索标签失败', error)
        if (active) {
          setOptions([])
          setLoading(false)
        }
      })
    }, query === '' ? 0 : 150)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query])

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
              className="tag-filter-selected-chip"
              style={{ '--tag-option-color': option.color } as CSSProperties}
            >
              {option.label}
              <button
                type="button"
                className="tag-filter-selected-remove"
                aria-label={`移除标签 ${option.label}`}
                onClick={() => toggle_option(option)}
              >×</button>
            </span>
          ))}
        </div>
      )}
      <input
        className="tag-filter-search"
        type="search"
        value={query}
        placeholder="请选择一个或多个标签"
        aria-label="搜索标签"
        onChange={event => setQuery(event.currentTarget.value)}
      />
      <div className="tag-filter-option-list">
        {loading
          ? <div className="tag-filter-option-message">加载中…</div>
          : options.length === 0
            ? <div className="tag-filter-option-message">没有找到标签</div>
            : options.map(option => {
              const checked = selected_options.some(current => current.value === option.value)
              return (
                <label key={option.value} className="tag-filter-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle_option(option)}
                  />
                  <span
                    className="tag-filter-option-chip"
                    style={{ '--tag-option-color': option.color } as CSSProperties}
                  >{option.label}</span>
                </label>
              )
            })}
      </div>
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
