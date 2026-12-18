import { tagID } from 'server/core/Tag'
import type { Tag, TagID } from 'server/core/Tag'
import type { Item } from '../../server/core/Item'
import {
  KeyboardEventHandler,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { requestAction } from 'web/api/action'
import { getTagColor, QUICK_TAG_COLOR_HEX } from '../../shared/quick-tags'
import {
  CONTENT_POLICY_LABELS,
  CONTENT_POLICY_VALUES,
  type ContentPolicy,
} from 'web/content-policy'
import { buildTagSelectionUpdate } from './sidebar-tag-selection'
import {
  getTagStickerTilt,
  getTagStickerTone,
  TagStickerIcon,
  type TagStickerTone,
} from './sidebar-tag-sticker'
import './sidebar.scss'
import pkg from '../../../package.json'

function SideBarLogo() {
  return <div className="sidebar-logo">MyRepository <span className="logo-version">v{pkg.version}</span></div>
}

export default function SideBarView(props: {
  selected_items: Item[]
  query_views?: ReactNode

  // items: Item[]
  onItemsUpdate(items: Pick<Item, 'id' | 'tags'>[]): Promise<boolean>
  onSubmitTags(): void
  onDeleteTags(): void
  onUpdateTag(): void
  content_policy: ContentPolicy
  on_content_policy_change(policy: ContentPolicy): void
}) {
  return (
    <>
      <aside className="sidebar-view">
        <div className="sidebar-float">
          <SideBarLogo />
          {props.query_views}
          <div className="sidebar-content-policy">
            <label>
              <span>内容策略：</span>
              <select
                value={props.content_policy}
                onChange={event => {
                  const value = event.target.value
                  if ((CONTENT_POLICY_VALUES as ReadonlyArray<string>).includes(value)) {
                    props.on_content_policy_change(value as ContentPolicy)
                  }
                }}
              >
                {CONTENT_POLICY_VALUES.map(value => (
                  <option key={value} value={value}>
                    {CONTENT_POLICY_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </aside>
      {props.selected_items.length > 0 && (
        <div
          className="sidebar-selection-floating"
          aria-label="已选项目的标签"
        >
          <MultiSelectSideBar
            selected_items={props.selected_items}
            onItemsUpdate={props.onItemsUpdate}
          />
        </div>
      )}
    </>
  )
}

export type TagOption = Readonly< {
  value: TagID
  label: string
  color: string
  isCommon?: boolean
  isFixed?: boolean
  isDisabled?: boolean
}>

type SidebarTagOption = TagOption & {
  tone: TagStickerTone
}

function to_sidebar_option(tag: Tag, isCommon: boolean): SidebarTagOption {
  const color = getTagColor(tag.attributes)
  return {
    value: tag.id,
    label: tag.name,
    color: color === null ? '#8e8e93' : QUICK_TAG_COLOR_HEX[color],
    tone: getTagStickerTone(tag),
    isDisabled: false,
    isCommon,
  }
}

function tagIsCommon(tag_id: TagID, items: Item[]): boolean {
  return items.every(item => {
    return item.tags.includes(tag_id)
  })
}

function MultiSelectSideBar({ selected_items, onItemsUpdate }: {
  selected_items: Item[],
  onItemsUpdate(items: Pick<Item, 'id' | 'tags'>[]): Promise<boolean>,
}) {
  const [selected_options, setSelectedOptions] = useState<SidebarTagOption[]>([])
  const [input_value, setInputValue] = useState('')
  const [sugest_options, setSugestOptions] = useState<SidebarTagOption[]>([])
  const [adding, setAdding] = useState(false)
  const [is_searching, setIsSearching] = useState(false)
  const [is_applying, setIsApplying] = useState(false)
  const applying_ref = useRef(false)
  const refresh_request_id_ref = useRef(0)
  const search_request_id_ref = useRef(0)
  const add_region_ref = useRef<HTMLDivElement>(null)
  const add_input_ref = useRef<HTMLInputElement>(null)

  const refreshTag = useCallback(function refreshTag() {
    const request_id = ++refresh_request_id_ref.current
    const will_request_tag_id = new Set<number>()

    selected_items.forEach(item => {
      item.tags.forEach(tag_id => {
        will_request_tag_id.add(tag_id)
      })
    })

    const tag_id_list = [...will_request_tag_id]

    ;(async () => {
      try {
        const tags: Tag[] = []
        for (const tag_id of tag_id_list) {
          tags.push(
            await requestAction('getTag', { tag_id: tagID(tag_id) })
          )
        }

        if (request_id !== refresh_request_id_ref.current) {
          return
        }

        setSelectedOptions(tags.map(tag => (
          to_sidebar_option(tag, tagIsCommon(tag.id, selected_items))
        )))
        setSugestOptions(() => [])
        setInputValue('')
      } catch (error) {
        console.error('加载标签失败', error)
      }
    })()
  }, [selected_items])

  useEffect(() => {
    refreshTag()
  }, [refreshTag])

  useEffect(() => {
    if (!adding) {
      return
    }
    add_input_ref.current?.focus({ preventScroll: true })
  }, [adding])

  useEffect(() => {
    if (!adding) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      if (add_region_ref.current?.contains(event.target as Node)) {
        return
      }
      close_add_menu()
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
    }
  }, [adding])

  useEffect(() => {
    if (!adding) {
      setIsSearching(false)
      return
    }
    const request_id = ++search_request_id_ref.current
    let cancelled = false
    const query = input_value.trim()
    setIsSearching(true)

    const timer = window.setTimeout(() => {
      requestAction('searchTag', query).then(tags => {
        if (cancelled || request_id !== search_request_id_ref.current) {
          return
        }
        setSugestOptions(
          tags
            .filter(tag => !selected_options.some(option => option.value === tag.id))
            .map(tag => to_sidebar_option(tag, true)),
        )
        setIsSearching(false)
      }).catch(error => {
        console.error('搜索标签失败', error)
        if (!cancelled && request_id === search_request_id_ref.current) {
          setSugestOptions([])
          setIsSearching(false)
        }
      })
    }, query.length === 0 ? 0 : 150)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [adding, input_value, selected_options])

  function close_add_menu() {
    search_request_id_ref.current += 1
    setAdding(false)
    setInputValue('')
    setSugestOptions([])
    setIsSearching(false)
  }

  async function apply_options(next_options: SidebarTagOption[]) {
    if (applying_ref.current) {
      return
    }
    applying_ref.current = true
    setIsApplying(true)
    refresh_request_id_ref.current += 1
    close_add_menu()
    setSelectedOptions(next_options)

    try {
      const updated = await onItemsUpdate(
        buildTagSelectionUpdate(selected_items, next_options),
      )
      if (!updated) {
        refreshTag()
      }
    } catch (error) {
      console.error('保存标签失败', error)
      refreshTag()
    } finally {
      applying_ref.current = false
      setIsApplying(false)
    }
  }

  async function create_tag_and_apply(tag_name: string) {
    if (applying_ref.current) {
      return
    }
    applying_ref.current = true
    setIsApplying(true)
    refresh_request_id_ref.current += 1
    close_add_menu()

    try {
      const tag = await requestAction('getTagIfNoexistsWillCreateIt', tag_name)
      if (selected_options.some(option => option.value === tag.id)) {
        refreshTag()
        return
      }
      const new_opt = to_sidebar_option(tag, true)
      const next_options = [...selected_options, new_opt]
      setSelectedOptions(next_options)

      const updated = await onItemsUpdate(
        buildTagSelectionUpdate(selected_items, next_options),
      )
      if (!updated) {
        refreshTag()
      }
    } catch (error) {
      console.error('创建标签失败', error)
      refreshTag()
    } finally {
      applying_ref.current = false
      setIsApplying(false)
    }
  }

  function add_option(option: SidebarTagOption) {
    if (applying_ref.current) {
      return
    }
    if (selected_options.some(current => current.value === option.value)) {
      return
    }
    void apply_options([...selected_options, option])
  }

  function remove_option(tag_id: TagID) {
    if (applying_ref.current) {
      return
    }
    void apply_options(selected_options.filter(option => option.value !== tag_id))
  }

  function clear_options() {
    if (applying_ref.current || selected_options.length === 0) {
      return
    }
    void apply_options([])
  }

  function toggle_add_menu() {
    if (applying_ref.current) {
      return
    }
    if (adding) {
      close_add_menu()
    } else {
      setAdding(true)
    }
  }

  const handle_input_key_down: KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close_add_menu()
      return
    }
    if (event.key !== 'Enter') {
      return
    }
    event.preventDefault()
    if (applying_ref.current || is_searching) {
      return
    }
    if (sugest_options.length > 0) {
      add_option(sugest_options[0])
      return
    }
    const tag_name = input_value.trim()
    if (tag_name.length > 0) {
      void create_tag_and_apply(tag_name)
    }
  }

  const has_selection = selected_items.length > 0

  return (
    <div className="selected-content">
      {has_selection && (
        <>
          <div className="sidebar-selection-header">
            <span className="sidebar-selection-title">
              <TagStickerIcon className="sidebar-selection-title-icon" />
              编辑标签
            </span>
            <div className="sidebar-selection-actions">
              <span
                className="sidebar-selection-status"
                aria-live="polite"
              >
                {is_applying ? '保存中…' : `已选 ${selected_items.length} 项`}
              </span>
              {selected_options.length > 0 && (
                <button
                  type="button"
                  className="sidebar-selection-clear"
                  disabled={is_applying}
                  onClick={clear_options}
                >清空</button>
              )}
            </div>
          </div>
          <div
            ref={add_region_ref}
            className="sidebar-tag-stickers"
            role="group"
            aria-label="已选标签"
          >
            {selected_options.map(option => (
              <span
                key={option.value}
                className={[
                  'sidebar-tag-sticker',
                  option.isCommon ? '' : 'is-private',
                ].filter(Boolean).join(' ')}
                data-tone={option.tone}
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
                  title={`移除 ${option.label}`}
                  disabled={is_applying}
                  onClick={() => remove_option(option.value)}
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
            <button
              type="button"
              className="sidebar-tag-add-trigger"
              aria-expanded={adding}
              aria-haspopup="dialog"
              disabled={is_applying}
              onClick={toggle_add_menu}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M8 3v10M3 8h10" />
              </svg>
              添加标签
            </button>
            {adding && (
              <div
                className="sidebar-tag-add-popover"
                role="dialog"
                aria-label="添加标签"
              >
                <div className="sidebar-tag-add-search">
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
                    ref={add_input_ref}
                    value={input_value}
                    placeholder="搜索或输入新标签…"
                    aria-label="搜索或创建标签"
                    onChange={event => {
                      setInputValue(event.currentTarget.value)
                      setSugestOptions([])
                    }}
                    onKeyDown={handle_input_key_down}
                  />
                </div>
                <div className="sidebar-tag-add-results">
                  {is_searching
                    ? (
                      <div className="sidebar-tag-add-message">搜索中…</div>
                    )
                    : sugest_options.length === 0
                      ? (
                        <div className="sidebar-tag-add-message">
                          {input_value.trim().length > 0
                            ? '没有找到标签，按 Enter 创建'
                            : '输入标签名以搜索或创建'}
                        </div>
                      )
                      : sugest_options.map(option => (
                        <button
                          key={option.value}
                          type="button"
                          className="sidebar-tag-add-option"
                          onClick={() => add_option(option)}
                        >
                          <span
                            className="sidebar-tag-add-option-icon"
                            data-tone={option.tone}
                          >
                            <TagStickerIcon />
                          </span>
                          <span className="sidebar-tag-add-option-label">
                            {option.label}
                          </span>
                        </button>
                      ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
