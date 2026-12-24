import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEventHandler,
} from 'react'

import type { Tag, TagID } from '../../shared/tag'
import { requestAction } from 'web/api/action'
import {
  getTagStickerTone,
  TagStickerIcon,
} from '../views/sidebar-tag-sticker'

import './TagSearchPicker.scss'

const TAG_SEARCH_DEBOUNCE_MS = 150

export type TagSearchPickerProps = {
  selected_tag_ids: ReadonlyArray<TagID>
  on_pick(tag: Tag): void
  exclude_selected?: boolean
  on_create?: (tag_name: string) => void
  on_escape?: () => void
  auto_focus?: boolean
  placeholder?: string
  aria_label?: string
}

export default function TagSearchPicker({
  selected_tag_ids,
  on_pick,
  exclude_selected = false,
  on_create,
  on_escape,
  auto_focus = false,
  placeholder = '搜索标签…',
  aria_label = '搜索标签',
}: TagSearchPickerProps) {
  const [query, setQuery] = useState('')
  const [tags, setTags] = useState<Tag[]>([])
  const [is_loading, setIsLoading] = useState(true)
  const [active_index, setActiveIndex] = useState(0)
  const input_ref = useRef<HTMLInputElement>(null)
  const results_ref = useRef<HTMLDivElement>(null)
  const base_id = useId().replaceAll(':', '')
  const list_id = `${base_id}-list`

  useEffect(() => {
    let active = true
    setIsLoading(true)
    const trimmed_query = query.trim()
    const timer = window.setTimeout(() => {
      requestAction('searchTag', trimmed_query).then(found_tags => {
        if (!active) {
          return
        }
        setTags(found_tags)
        setActiveIndex(0)
        setIsLoading(false)
      }).catch(error => {
        console.error('搜索标签失败', error)
        if (!active) {
          return
        }
        setTags([])
        setIsLoading(false)
      })
    }, trimmed_query.length === 0 ? 0 : TAG_SEARCH_DEBOUNCE_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query])

  useEffect(() => {
    if (auto_focus) {
      input_ref.current?.focus({ preventScroll: true })
    }
  }, [auto_focus])

  const selected_ids = new Set<TagID>(selected_tag_ids)
  const visible_tags = exclude_selected
    ? tags.filter(tag => !selected_ids.has(tag.id))
    : tags
  const safe_active_index = visible_tags.length === 0
    ? -1
    : Math.min(active_index, visible_tags.length - 1)
  const active_tag = safe_active_index === -1 ? null : visible_tags[safe_active_index]
  const option_id = (tag_id: TagID) => `${base_id}-option-${tag_id}`

  useEffect(() => {
    if (safe_active_index < 0) {
      return
    }
    const results = results_ref.current
    if (results === null) {
      return
    }
    const active = results.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [safe_active_index, visible_tags.length])

  function change_query(next_query: string) {
    setQuery(next_query)
    setTags([])
    setActiveIndex(0)
    setIsLoading(true)
  }

  const handle_key_down: KeyboardEventHandler<HTMLInputElement> = event => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (visible_tags.length === 0) {
        return
      }
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex(index => (
        (Math.min(index, visible_tags.length - 1) + direction + visible_tags.length)
        % visible_tags.length
      ))
      return
    }
    if (event.key === 'Escape' && on_escape) {
      event.preventDefault()
      on_escape()
      return
    }
    if (event.key !== 'Enter') {
      return
    }
    event.preventDefault()
    if (is_loading) {
      return
    }
    if (active_tag !== null) {
      on_pick(active_tag)
      return
    }
    const tag_name = query.trim()
    if (tag_name.length > 0) {
      on_create?.(tag_name)
    }
  }

  return (
    <div className="tag-search-picker">
      <div className="tag-search-picker-search">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m15.5 15.5 4.3 4.3" />
        </svg>
        <input
          ref={input_ref}
          value={query}
          placeholder={placeholder}
          aria-label={aria_label}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible_tags.length > 0}
          aria-controls={list_id}
          aria-activedescendant={active_tag === null ? undefined : option_id(active_tag.id)}
          onChange={event => change_query(event.currentTarget.value)}
          onKeyDown={handle_key_down}
        />
      </div>
      <div
        ref={results_ref}
        id={list_id}
        className="tag-search-picker-results"
        role="listbox"
        aria-label={aria_label}
      >
        {is_loading
          ? (
            <div className="tag-search-picker-message">搜索中…</div>
          )
          : visible_tags.length === 0
            ? (
              <div className="tag-search-picker-message">
                {query.trim().length > 0
                  ? on_create === undefined
                    ? '没有找到标签'
                    : '没有找到标签，按 Enter 创建'
                  : '输入标签名以搜索或创建'}
              </div>
            )
            : visible_tags.map((tag, index) => {
              const is_active = index === safe_active_index
              const is_selected = selected_ids.has(tag.id)
              return (
                <button
                  key={tag.id}
                  id={option_id(tag.id)}
                  type="button"
                  role="option"
                  aria-selected={is_selected}
                  data-active={is_active ? 'true' : undefined}
                  className={[
                    'tag-search-picker-option',
                    is_active ? 'is-active' : '',
                    is_selected ? 'is-selected' : '',
                  ].filter(Boolean).join(' ')}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => on_pick(tag)}
                >
                  <span
                    className="tag-search-picker-icon"
                    data-tone={getTagStickerTone(tag)}
                  >
                    <TagStickerIcon />
                  </span>
                  <span className="tag-search-picker-label">
                    {tag.title}
                  </span>
                  <span className="tag-search-picker-check" aria-hidden="true">
                    {is_selected && (
                      <svg viewBox="0 0 16 16" fill="none">
                        <path
                          d="m3.5 8.2 2.8 2.8 6.2-6.2"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                </button>
              )
            })}
      </div>
    </div>
  )
}
