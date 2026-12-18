import { tagID } from 'server/core/Tag'
import type { Tag, TagID } from 'server/core/Tag'
import type { Item } from '../../server/core/Item'
import {
  KeyboardEventHandler,
  ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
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
import type { LibraryViewId } from './Library/display'
import { computePopoverPosition } from './Library/shared/menu-position'
import type { SelectionClickPoint } from './Library/shared/selection-click-context'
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
  query_views?: ReactNode

  onSubmitTags(): void
  onDeleteTags(): void
  onUpdateTag(): void
  content_policy: ContentPolicy
  on_content_policy_change(policy: ContentPolicy): void
}) {
  return (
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

export function SelectedItemsTagEditor({
  selected_items,
  onItemsUpdate,
  view_id,
  selection_click,
}: {
  selected_items: Item[],
  onItemsUpdate(items: Pick<Item, 'id' | 'tags'>[]): Promise<boolean>,
  view_id: LibraryViewId,
  selection_click: SelectionClickPoint | null,
}) {
  const selection_key = selected_items.map(item => item.id).join(',')
  const [selected_options, setSelectedOptions] = useState<SidebarTagOption[]>([])
  const [input_value, setInputValue] = useState('')
  const [sugest_options, setSugestOptions] = useState<SidebarTagOption[]>([])
  const [adding, setAdding] = useState(false)
  const [is_searching, setIsSearching] = useState(false)
  const [is_applying, setIsApplying] = useState(false)
  const [add_popover_placement, setAddPopoverPlacement] = useState<'above' | 'below' | null>(null)
  const [sticker_scroll_height, setStickerScrollHeight] = useState<number | null>(null)
  const [copied_tag_id, setCopiedTagId] = useState<TagID | null>(null)
  const [ready_selection_key, setReadySelectionKey] = useState<string | null>(null)
  const [anchor_position, setAnchorPosition] = useState<{
    selection_key: string
    top: number
    left: number
  } | null>(null)
  const applying_ref = useRef(false)
  const refresh_request_id_ref = useRef(0)
  const search_request_id_ref = useRef(0)
  const add_region_ref = useRef<HTMLDivElement>(null)
  const add_input_ref = useRef<HTMLInputElement>(null)
  const add_popover_ref = useRef<HTMLDivElement>(null)
  const sticker_list_ref = useRef<HTMLDivElement>(null)
  const editor_ref = useRef<HTMLDivElement>(null)
  const flight_ref = useRef<Animation | null>(null)
  const last_animated_click_seq_ref = useRef<number | null>(null)
  const last_ready_count_ref = useRef(0)
  const last_ready_selection_key_ref = useRef<string | null>(null)
  const copy_request_id_ref = useRef(0)
  const copy_tooltip_timer_ref = useRef<number | null>(null)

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
        setReadySelectionKey(selection_key)
      } catch (error) {
        console.error('加载标签失败', error)
        if (request_id === refresh_request_id_ref.current) {
          setSelectedOptions([])
          setSugestOptions([])
          setReadySelectionKey(selection_key)
        }
      }
    })()
  }, [selected_items, selection_key])

  useEffect(() => {
    refreshTag()
  }, [refreshTag])

  const is_ready = ready_selection_key === selection_key
  const should_anchor_single = selected_items.length === 1

  useLayoutEffect(() => {
    if (!is_ready || !should_anchor_single) {
      return
    }
    const editor = editor_ref.current
    const anchor = document.querySelector<HTMLElement>(
      `.library-view [data-library-item-id="${selected_items[0].id}"]`,
    )
    if (editor === null || anchor === null) {
      setAnchorPosition(null)
      return
    }
    const anchor_element = anchor

    function update_anchor_position() {
      if (editor === null) {
        return
      }
      const view_rect = anchor_element.closest('.items-view')?.getBoundingClientRect()
      const top_bar_rect = anchor_element
        .closest('.main-view')
        ?.querySelector<HTMLElement>('.main-top-bar')
        ?.getBoundingClientRect()
      const visible_top = Math.max(
        view_rect?.top ?? 0,
        top_bar_rect?.bottom ?? 0,
        0,
      )
      const visible_left = Math.max(view_rect?.left ?? 0, 0)
      const visible_right = Math.min(view_rect?.right ?? window.innerWidth, window.innerWidth)
      const visible_bottom = Math.min(view_rect?.bottom ?? window.innerHeight, window.innerHeight)
      const trigger_rect = anchor_element.getBoundingClientRect()
      const panel_width = editor.offsetWidth
      const panel_height = editor.offsetHeight
      const position = computePopoverPosition({
        trigger: {
          top: trigger_rect.top - visible_top,
          bottom: trigger_rect.bottom - visible_top,
          left: trigger_rect.left - visible_left,
          right: trigger_rect.right - visible_left,
          width: trigger_rect.width,
          height: trigger_rect.height,
        },
        panel: {
          top: 0,
          bottom: panel_height,
          left: 0,
          right: panel_width,
          width: panel_width,
          height: panel_height,
        },
        viewport: {
          width: Math.max(0, visible_right - visible_left),
          height: Math.max(0, visible_bottom - visible_top),
        },
        preferred_side: view_id === 'list' ? 'bottom' : 'right',
        margin: 10,
        gap: 12,
      })
      const top = visible_top + position.top
      const left = visible_left + position.left
      setAnchorPosition(current => (
        current !== null
        && current.selection_key === selection_key
        && current.top === top
        && current.left === left
          ? current
          : { selection_key, top, left }
      ))
    }

    update_anchor_position()
    window.addEventListener('resize', update_anchor_position)
    window.addEventListener('scroll', update_anchor_position, true)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_anchor_position)
      observer.observe(editor)
      observer.observe(anchor_element)
    }
    return () => {
      window.removeEventListener('resize', update_anchor_position)
      window.removeEventListener('scroll', update_anchor_position, true)
      observer?.disconnect()
    }
  }, [is_ready, selected_items, selection_key, should_anchor_single, view_id])

  useLayoutEffect(() => {
    if (!is_ready) {
      return
    }
    if (
      should_anchor_single
      && (
        anchor_position === null
        || anchor_position.selection_key !== selection_key
      )
    ) {
      return
    }

    const previous_count = last_ready_count_ref.current
    const count = selected_items.length
    last_ready_count_ref.current = count
    last_ready_selection_key_ref.current = selection_key

    const click = selection_click
    if (click === null || click.seq === last_animated_click_seq_ref.current) {
      return
    }
    last_animated_click_seq_ref.current = click.seq

    const editor = editor_ref.current
    if (editor === null) {
      return
    }
    flight_ref.current?.cancel()
    flight_ref.current = null
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    const rect = editor.getBoundingClientRect()
    const center_x = rect.left + rect.width / 2
    const center_y = rect.top + rect.height / 2
    const base_transform = should_anchor_single ? '' : 'translateX(-50%) '

    const should_slide = (
      (previous_count === 1 && count === 2)
      || (previous_count === 2 && count === 1)
    )
    if (should_slide) {
      const previous_center = click.previous_editor_center
      if (previous_center === null) {
        return
      }
      const slide_base = base_transform.trim()
      const slide_start = [
        `translate(${previous_center.x - center_x}px, ${previous_center.y - center_y}px)`,
        slide_base,
      ].filter(Boolean).join(' ')
      const slide_end = slide_base === '' ? 'translate(0px, 0px)' : slide_base
      flight_ref.current = editor.animate(
        [
          {
            opacity: 1,
            transform: slide_start,
          },
          {
            opacity: 1,
            transform: slide_end,
          },
        ],
        {
          duration: 240,
          easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
        },
      )
      return
    }

    const should_fly = (
      (previous_count === 0 && count === 1)
      || (previous_count === 1 && count === 1)
    )
    if (!should_fly) {
      return
    }

    const offset_x = click.x - center_x
    const offset_y = click.y - center_y
    flight_ref.current = editor.animate(
      [
        {
          opacity: 0,
          transform: `translate(${offset_x}px, ${offset_y}px) ${base_transform}scale(0.32)`,
        },
        {
          opacity: 1,
          transform: `${base_transform}scale(1)`,
        },
      ],
      {
        duration: 260,
        easing: 'cubic-bezier(0.16, 0.84, 0.32, 1)',
      },
    )
  }, [anchor_position, is_ready, selected_items, selection_click, selection_key, should_anchor_single])

  useEffect(() => {
    if (!adding || add_popover_placement === null) {
      return
    }
    add_input_ref.current?.focus({ preventScroll: true })
  }, [adding, add_popover_placement])

  useLayoutEffect(() => {
    if (!adding) {
      setAddPopoverPlacement(null)
      return
    }
    const region = add_region_ref.current
    const popover = add_popover_ref.current
    if (region === null || popover === null) {
      return
    }
    function update_add_popover_placement() {
      if (region === null || popover === null) {
        return
      }
      const view_rect = region.closest('.items-view')?.getBoundingClientRect()
      const top_bar_rect = region
        .closest('.main-view')
        ?.querySelector<HTMLElement>('.main-top-bar')
        ?.getBoundingClientRect()
      const visible_top = Math.max(
        view_rect?.top ?? 0,
        top_bar_rect?.bottom ?? 0,
        0,
      )
      const visible_bottom = Math.min(view_rect?.bottom ?? window.innerHeight, window.innerHeight)
      const region_rect = region.getBoundingClientRect()
      const popover_height = popover.offsetHeight
      const above_space = region_rect.top - visible_top
      const below_space = visible_bottom - region_rect.bottom
      const placement = (
        above_space >= popover_height + 12
          ? 'above'
          : below_space >= popover_height + 12
            ? 'below'
            : above_space >= below_space ? 'above' : 'below'
      ) as 'above' | 'below'
      setAddPopoverPlacement(current => current === placement ? current : placement)
    }
    update_add_popover_placement()
    window.addEventListener('resize', update_add_popover_placement)
    window.addEventListener('scroll', update_add_popover_placement, true)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_add_popover_placement)
      observer.observe(popover)
    }
    return () => {
      window.removeEventListener('resize', update_add_popover_placement)
      window.removeEventListener('scroll', update_add_popover_placement, true)
      observer?.disconnect()
    }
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

  useEffect(() => () => {
    copy_request_id_ref.current += 1
    if (copy_tooltip_timer_ref.current !== null) {
      window.clearTimeout(copy_tooltip_timer_ref.current)
      copy_tooltip_timer_ref.current = null
    }
  }, [])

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
    setAddPopoverPlacement(null)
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

  async function copy_tag_name(tag_id: TagID, label: string) {
    const request_id = ++copy_request_id_ref.current
    try {
      await navigator.clipboard.writeText(label)
    } catch (error) {
      console.error('复制标签名失败', error)
      return
    }
    if (request_id !== copy_request_id_ref.current) {
      return
    }
    setCopiedTagId(tag_id)
    if (copy_tooltip_timer_ref.current !== null) {
      window.clearTimeout(copy_tooltip_timer_ref.current)
    }
    copy_tooltip_timer_ref.current = window.setTimeout(() => {
      setCopiedTagId(null)
      copy_tooltip_timer_ref.current = null
    }, 1500)
  }

  function toggle_add_menu() {
    if (applying_ref.current) {
      return
    }
    if (adding) {
      close_add_menu()
    } else {
      setAddPopoverPlacement(null)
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
  const displayed_count = is_ready ? selected_items.length : last_ready_count_ref.current
  const displayed_selection_key = is_ready
    ? selection_key
    : last_ready_selection_key_ref.current

  useLayoutEffect(() => {
    const list = sticker_list_ref.current
    if (list === null) {
      return
    }
    const list_element = list
    function measure_sticker_rows() {
      const items = Array.from(list_element.children).filter((child): child is HTMLElement => (
        child instanceof HTMLElement
        && (
          child.classList.contains('sidebar-tag-sticker')
          || child.classList.contains('sidebar-tag-add-trigger')
        )
      ))
      const row_bottoms = new Map<number, number>()
      for (const item of items) {
        const row_top = Math.round(item.offsetTop)
        row_bottoms.set(
          row_top,
          Math.max(row_bottoms.get(row_top) ?? 0, item.offsetTop + item.offsetHeight),
        )
      }
      const bottoms = [...row_bottoms.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, bottom]) => bottom)
      if (bottoms.length <= 5) {
        setStickerScrollHeight(null)
        return
      }
      const padding_bottom = Number.parseFloat(
        window.getComputedStyle(list_element).paddingBottom,
      ) || 0
      setStickerScrollHeight(Math.ceil(bottoms[4] + padding_bottom))
    }

    measure_sticker_rows()
    window.addEventListener('resize', measure_sticker_rows)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure_sticker_rows)
      observer.observe(list_element)
    }
    return () => {
      window.removeEventListener('resize', measure_sticker_rows)
      observer?.disconnect()
    }
  }, [adding, displayed_count, selected_options, view_id])

  if (!has_selection || displayed_count === 0) {
    return null
  }

  const anchored = displayed_count === 1
  const visible_anchor = (
    anchor_position !== null
    && anchor_position.selection_key === displayed_selection_key
      ? anchor_position
      : null
  )
  const wrapper_style: CSSProperties | undefined = anchored
    ? visible_anchor === null
      ? { visibility: 'hidden' }
      : { top: visible_anchor.top, left: visible_anchor.left }
    : undefined

  return (
    <div
      ref={editor_ref}
      className={`sidebar-selection-floating${anchored ? ' is-anchored' : ''}`}
      aria-label="已选项目的标签"
      style={wrapper_style}
    >
      <div ref={add_region_ref} className="selected-content">
          <div
            ref={sticker_list_ref}
            className={`sidebar-tag-stickers${sticker_scroll_height === null ? '' : ' is-scrolling'}`}
            style={sticker_scroll_height === null ? undefined : {
              maxHeight: `${sticker_scroll_height}px`,
            }}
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
                <button
                  type="button"
                  className="sidebar-tag-sticker-copy"
                  aria-label={`复制标签名 ${option.label}`}
                  title="点击复制标签名"
                  onClick={() => { void copy_tag_name(option.value, option.label) }}
                >
                  <TagStickerIcon className="sidebar-tag-sticker-icon" />
                  <span className="sidebar-tag-sticker-label">{option.label}</span>
                </button>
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
                {copied_tag_id === option.value && (
                  <span className="sidebar-tag-sticker-copied" role="status">
                    已复制
                  </span>
                )}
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
          </div>
          {adding && (
              <div
                ref={add_popover_ref}
                className={[
                  'sidebar-tag-add-popover',
                  add_popover_placement === null
                    ? 'is-measuring'
                    : add_popover_placement === 'below'
                      ? 'is-below'
                      : '',
                ].filter(Boolean).join(' ')}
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
    </div>
  )
}
