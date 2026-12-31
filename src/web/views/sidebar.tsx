import type { ContentItemView } from '../../shared/item'
import { tagID } from '../../shared/tag'
import { item_tag_ids } from '../../shared/item'
import type { Tag, TagID } from '../../shared/tag'
import type { Item } from '../../shared/item'
import {
  ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { requestAction } from 'web/api/action'
import TagSearchPicker from '../components/TagSearchPicker'
import { getTagColor, QUICK_TAG_COLOR_HEX } from '../../shared/quick-tags'
import type { ContentPolicy } from 'web/content-policy'
import ContentPolicySelect from './ContentPolicySelect'
import { buildTagSelectionUpdate } from './sidebar-tag-selection'
import type { LibraryViewId } from './Library/display'
import { computePopoverPosition } from '../utils/menu-position'
import { computeSelectionEditorCenter } from './Library/shared/selection-editor-position'
import {
  getTagStickerTilt,
  getTagStickerTone,
  TagStickerIcon,
  type TagStickerTone,
} from './sidebar-tag-sticker'
import './sidebar.scss'
import pkg from '../../../package.json'

const TAG_EDITOR_REVEAL_DURATION_MS = 260
function editor_bottom(editor: HTMLElement): number {
  const value = Number.parseFloat(window.getComputedStyle(editor).bottom)
  if (Number.isFinite(value)) {
    return value
  }
  return window.innerHeight - editor.getBoundingClientRect().bottom
}

function transparent_box_shadow(shadow: string): string {
  return shadow.replace(/rgba?\([^)]*\)/g, 'rgba(0, 0, 0, 0)')
}

const TAG_ADD_POPOVER_GAP_PX = 12
const TAG_ADD_POPOVER_MIN_HEIGHT_PX = 80
const COPIED_TAG_TOOLTIP_MS = 1500
const VISIBLE_STICKER_ROW_COUNT = 5

function SideBarLogo() {
  return <div className="sidebar-logo">MyRepository <span className="logo-version">v{pkg.version}</span></div>
}

export function SidebarPreferencesEntry({
  active,
  onSelect,
}: {
  active: boolean
  onSelect(): void
}) {
  return (
    <div className="sidebar-preferences-section">
      <div className="sidebar-preferences-header">设置</div>
      <button
        type="button"
        className={`sidebar-preferences-entry${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
        onClick={onSelect}
      >
        偏好设置
      </button>
    </div>
  )
}

export default function SideBarView(props: {
  query_views?: ReactNode
  documents?: ReactNode
  preferences_active?: boolean
  on_select_preferences?: () => void

  onSubmitTags(): void
  onDeleteTags(): void
  onUpdateTag(): void
  content_policy: ContentPolicy
  on_content_policy_change(policy: ContentPolicy): void
  content_policy_unavailable?: boolean
}) {
  return (
    <aside className="sidebar-view">
        <div className="sidebar-float">
          <SideBarLogo />
          {props.query_views}
          {props.on_select_preferences !== undefined && (
            <SidebarPreferencesEntry
              active={props.preferences_active === true}
              onSelect={props.on_select_preferences}
            />
          )}
          {props.documents}
          <div className="sidebar-content-policy">
            {props.content_policy_unavailable
              ? (
                <span className="sidebar-content-policy-unavailable">
                  “内容策略”暂时不可用
                </span>
              )
              : (
                <ContentPolicySelect value={props.content_policy} onChange={props.on_content_policy_change} />
              )}
          </div>
        </div>
      </aside>
  )
}

export type TagOption = Readonly< {
  value: TagID
  label: string
  color: string
  tone?: TagStickerTone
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
    label: tag.title,
    color: color === null ? '#8e8e93' : QUICK_TAG_COLOR_HEX[color],
    tone: getTagStickerTone(tag),
    isDisabled: false,
    isCommon,
  }
}

function tagIsCommon(tag_id: TagID, items: Item[]): boolean {
  return items.every(item => {
    return item_tag_ids(item).includes(tag_id)
  })
}

export function SelectedItemsTagEditor({
  selected_items,
  onItemsUpdate,
  view_id,
  embedded = false,
}: {
  selected_items: Item[],
  onItemsUpdate(items: Pick<ContentItemView, 'id' | 'tags'>[]): Promise<boolean>,
  view_id: LibraryViewId,
  embedded?: boolean,
}) {
  const selection_key = selected_items.map(item => item.id).join(',')
  const previous_selected_items_ref = useRef<Item[]>(selected_items)
  if (selected_items.length > 0) {
    previous_selected_items_ref.current = selected_items
  }
  const display_selected_items = selected_items.length > 0
    ? selected_items
    : previous_selected_items_ref.current
  const [selected_options, setSelectedOptions] = useState<SidebarTagOption[]>([])
  const [adding, setAdding] = useState(false)
  const [is_applying, setIsApplying] = useState(false)
  const [add_popover_placement, setAddPopoverPlacement] = useState<'above' | 'below' | 'left' | null>(null)
  const [add_popover_max_height, setAddPopoverMaxHeight] = useState<number | null>(null)
  const [add_popover_left_position, setAddPopoverLeftPosition] = useState<{
    left: number
    top: number
    width: number
  } | null>(null)
  const [sticker_scroll_height, setStickerScrollHeight] = useState<number | null>(null)
  const [copied_tag_id, setCopiedTagId] = useState<TagID | null>(null)
  const [ready_selection_key, setReadySelectionKey] = useState<string | null>(null)
  const [selection_center_x, setSelectionCenterX] = useState<number | null>(null)
  const applying_ref = useRef(false)
  const refresh_request_id_ref = useRef(0)
  const add_region_ref = useRef<HTMLDivElement | null>(null)
  const add_popover_ref = useRef<HTMLDivElement | null>(null)
  const sticker_list_ref = useRef<HTMLDivElement | null>(null)
  const editor_ref = useRef<HTMLDivElement | null>(null)
  const flight_ref = useRef<Animation | null>(null)
  const last_ready_count_ref = useRef(0)
  const exit_active_ref = useRef(false)
  const [, setExitRenderKey] = useState(0)
  const copy_request_id_ref = useRef(0)
  const copy_tooltip_timer_ref = useRef<number | null>(null)

  const refreshTag = useCallback(function refreshTag() {
    const request_id = ++refresh_request_id_ref.current
    const will_request_tag_id = new Set<number>()

    selected_items.forEach(item => {
      item_tag_ids(item).forEach(tag_id => {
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
        setReadySelectionKey(selection_key)
      } catch (error) {
        console.error('加载标签失败', error)
        if (request_id === refresh_request_id_ref.current) {
          setSelectedOptions([])
          setReadySelectionKey(selection_key)
        }
      }
    })()
  }, [selected_items, selection_key])

  useEffect(() => {
    if (selected_items.length > 0) {
      refreshTag()
    }
  }, [refreshTag])

  const is_ready = ready_selection_key === selection_key
  const is_coverflow = view_id === 'coverflow'

  useLayoutEffect(() => {
    if (is_coverflow) {
      setSelectionCenterX(null)
      return
    }
    const editor = editor_ref.current
    if (editor === null) {
      setSelectionCenterX(null)
      return
    }
    const editor_element = editor
    const pane = editor.closest<HTMLElement>('.workspace-pane')
    const selected_ids = new Set(display_selected_items.map(item => Number(item.id)))
    const selected_elements = Array.from(
      (pane ?? document).querySelectorAll<HTMLElement>('[data-library-item-id], [data-import-item-id]'),
    ).filter(element => (
      selected_ids.has(Number(element.dataset.libraryItemId ?? element.dataset.importItemId))
    ))
    const sidebar = document.querySelector<HTMLElement>('.sidebar-float')

    function update_center() {
      const bounds = pane?.getBoundingClientRect()
      const rects = selected_elements
        .map(element => element.getBoundingClientRect())
        .filter(rect => rect.width > 0 && rect.height > 0)
        .map(rect => ({ left: rect.left, right: rect.right }))
      const next_center = computeSelectionEditorCenter(rects, {
        sidebar_right: bounds?.left ?? sidebar?.getBoundingClientRect().right ?? 0,
        viewport_width: bounds?.right ?? document.documentElement.clientWidth,
        editor_width: editor_element.offsetWidth,
      })
      const center = next_center == null ? null : next_center - (bounds?.left ?? 0)
      setSelectionCenterX(current => current === center ? current : center)
    }

    update_center()
    window.addEventListener('resize', update_center)
    window.addEventListener('scroll', update_center, true)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_center)
      observer.observe(editor_element)
      if (pane) observer.observe(pane)
      for (const element of selected_elements) {
        observer.observe(element)
      }
    }
    return () => {
      window.removeEventListener('resize', update_center)
      window.removeEventListener('scroll', update_center, true)
      observer?.disconnect()
    }
  }, [display_selected_items, is_coverflow, is_ready, view_id])

  useLayoutEffect(() => {
    if (is_coverflow) {
      last_ready_count_ref.current = selected_items.length
      return
    }
    if (selected_items.length === 0) {
      return
    }
    if (exit_active_ref.current) {
      exit_active_ref.current = false
      const editor = editor_ref.current
      const start_bottom = editor === null ? 0 : editor_bottom(editor)
      const start_shadow = editor === null
        ? ''
        : window.getComputedStyle(editor).boxShadow
      flight_ref.current?.cancel()
      flight_ref.current = null
      last_ready_count_ref.current = selected_items.length
      if (
        editor !== null
        && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ) {
        const end_shadow = window.getComputedStyle(editor).boxShadow
        if (start_bottom < 0 || start_shadow !== end_shadow) {
          flight_ref.current = editor.animate(
            [
              {
                bottom: `${start_bottom}px`,
                boxShadow: start_shadow,
              },
              {
                bottom: '0px',
                boxShadow: end_shadow,
              },
            ],
            {
              duration: TAG_EDITOR_REVEAL_DURATION_MS,
              easing: 'cubic-bezier(0.16, 0.84, 0.32, 1)',
            },
          )
        }
      }
    }
    if (!is_ready) {
      return
    }
    const previous_count = last_ready_count_ref.current
    const count = selected_items.length
    last_ready_count_ref.current = count
    if (previous_count !== 0) {
      return
    }

    const editor = editor_ref.current
    if (editor === null) {
      return
    }
    flight_ref.current?.cancel()
    flight_ref.current = null
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    const reveal_height = editor.getBoundingClientRect().height
    const full_shadow = window.getComputedStyle(editor).boxShadow
    flight_ref.current = editor.animate(
      [
        {
          bottom: `${-reveal_height}px`,
          boxShadow: transparent_box_shadow(full_shadow),
        },
        {
          bottom: '0px',
          boxShadow: full_shadow,
        },
      ],
      {
        duration: TAG_EDITOR_REVEAL_DURATION_MS,
        easing: 'cubic-bezier(0.16, 0.84, 0.32, 1)',
      },
    )
  }, [is_coverflow, is_ready, selected_items.length])

  useLayoutEffect(() => {
    if (is_coverflow || selected_items.length > 0) {
      return
    }
    if (exit_active_ref.current) {
      return
    }
    if (previous_selected_items_ref.current.length === 0) {
      return
    }
    refresh_request_id_ref.current += 1
    if (last_ready_count_ref.current === 0) {
      previous_selected_items_ref.current = []
      setExitRenderKey(value => value + 1)
      return
    }

    exit_active_ref.current = true
    const editor = editor_ref.current
    const start_bottom = editor === null ? 0 : editor_bottom(editor)
    const start_shadow = editor === null
      ? ''
      : window.getComputedStyle(editor).boxShadow
    flight_ref.current?.cancel()
    flight_ref.current = null

    function finish_exit() {
      if (!exit_active_ref.current) {
        return
      }
      exit_active_ref.current = false
      flight_ref.current = null
      last_ready_count_ref.current = 0
      previous_selected_items_ref.current = []
      setSelectedOptions([])
      setReadySelectionKey(null)
      close_add_menu()
      setExitRenderKey(value => value + 1)
    }

    if (
      editor === null
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      finish_exit()
      return
    }

    const height = editor.getBoundingClientRect().height
    const animation = editor.animate(
      [
        {
          bottom: `${start_bottom}px`,
          boxShadow: start_shadow,
        },
        {
          bottom: `${-height}px`,
          boxShadow: transparent_box_shadow(start_shadow),
        },
      ],
      {
        duration: TAG_EDITOR_REVEAL_DURATION_MS,
        easing: 'cubic-bezier(0.16, 0.84, 0.32, 1)',
        fill: 'forwards',
      },
    )
    flight_ref.current = animation
    animation.finished.then(() => {
      if (flight_ref.current === animation) {
        finish_exit()
      }
    }).catch(() => {})
  }, [is_coverflow, selected_items.length])

  useLayoutEffect(() => {
    if (!adding) {
      setAddPopoverPlacement(null)
      setAddPopoverMaxHeight(null)
      setAddPopoverLeftPosition(null)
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
      const view_rect = (
        region.closest('.items-view')
        ?? region.closest('.bulk-transform-tag-sidebar')
        ?? region.closest('.workspace-pane')
      )?.getBoundingClientRect()
      const top_bar_rect = region
        .closest('.main-view, .bulk-transform-view')
        ?.querySelector<HTMLElement>('.main-top-bar')
        ?.getBoundingClientRect()
      const visible_top = Math.max(
        view_rect?.top ?? 0,
        top_bar_rect?.bottom ?? 0,
        0,
      )
      const visible_bottom = Math.min(view_rect?.bottom ?? window.innerHeight, window.innerHeight)
      const visible_left = Math.max(view_rect?.left ?? 0, 0)
      const visible_right = Math.min(
        view_rect?.right ?? window.innerWidth,
        window.innerWidth,
      )
      const region_rect = (
        sticker_list_ref.current ?? region
      ).getBoundingClientRect()
      const popover_height = Math.max(popover.offsetHeight, popover.scrollHeight)
      const above_space = region_rect.top - visible_top
      const below_space = visible_bottom - region_rect.bottom
      let max_height: number | null = null
      let placement: 'above' | 'below' | 'left' | null = null
      let left_position: {
        left: number
        top: number
        width: number
      } | null = null
      const coverflow_sidebar = region.closest<HTMLElement>('.coverflow-sidebar')
      const add_trigger = region.querySelector<HTMLElement>('.sidebar-tag-add-trigger')
      if (coverflow_sidebar !== null && add_trigger !== null) {
        const sidebar_rect = coverflow_sidebar.getBoundingClientRect()
        const trigger_rect = add_trigger.getBoundingClientRect()
        const panel_width = popover.getBoundingClientRect().width
        const position = computePopoverPosition({
          trigger: {
            top: trigger_rect.top - visible_top,
            bottom: trigger_rect.bottom - visible_top,
            left: sidebar_rect.left - visible_left,
            right: sidebar_rect.left - visible_left,
            width: 0,
            height: trigger_rect.height,
          },
          panel: {
            top: 0,
            bottom: popover_height,
            left: 0,
            right: panel_width,
            width: panel_width,
            height: popover_height,
          },
          viewport: {
            width: Math.max(0, visible_right - visible_left),
            height: Math.max(0, visible_bottom - visible_top),
          },
          preferred_side: 'left',
          margin: 0,
          gap: 0,
        })
        if (position.side === 'left') {
          placement = 'left'
          left_position = {
            left: visible_left + position.left,
            top: visible_top + position.top,
            width: panel_width,
          }
          max_height = Math.max(
            TAG_ADD_POPOVER_MIN_HEIGHT_PX,
            Math.floor(visible_bottom - visible_top),
          )
        }
      }
      if (placement === null) {
        placement = (
        above_space >= popover_height + TAG_ADD_POPOVER_GAP_PX
          ? 'above'
          : below_space >= popover_height + TAG_ADD_POPOVER_GAP_PX
            ? 'below'
            : (() => {
              max_height = Math.max(
                TAG_ADD_POPOVER_MIN_HEIGHT_PX,
                Math.floor(
                  Math.max(above_space, below_space) - TAG_ADD_POPOVER_GAP_PX,
                ),
              )
              return above_space >= below_space ? 'above' : 'below'
            })()
        )
      }
      setAddPopoverPlacement(current => current === placement ? current : placement)
      setAddPopoverMaxHeight(current => current === max_height ? current : max_height)
      setAddPopoverLeftPosition(current => (
        current === left_position
        || (
          current !== null
          && left_position !== null
          && current.left === left_position.left
          && current.top === left_position.top
          && current.width === left_position.width
        )
          ? current
          : left_position
      ))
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
      const target = event.target
      if (
        target instanceof Element
        && (
          add_popover_ref.current?.contains(target)
          || (
            sticker_list_ref.current?.contains(target)
            && target.closest('.sidebar-tag-sticker, .sidebar-tag-add-trigger') !== null
          )
        )
      ) {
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
    refresh_request_id_ref.current += 1
    flight_ref.current?.cancel()
    flight_ref.current = null
    if (copy_tooltip_timer_ref.current !== null) {
      window.clearTimeout(copy_tooltip_timer_ref.current)
      copy_tooltip_timer_ref.current = null
    }
  }, [])

  function close_add_menu() {
    setAdding(false)
    setAddPopoverPlacement(null)
    setAddPopoverMaxHeight(null)
    setAddPopoverLeftPosition(null)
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
        buildTagSelectionUpdate(selected_items as Pick<ContentItemView, 'id' | 'tags'>[], next_options),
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
        buildTagSelectionUpdate(selected_items as Pick<ContentItemView, 'id' | 'tags'>[], next_options),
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
    }, COPIED_TAG_TOOLTIP_MS)
  }

  function toggle_add_menu() {
    if (applying_ref.current) {
      return
    }
    if (adding) {
      close_add_menu()
    } else {
      setAddPopoverPlacement(null)
      setAddPopoverMaxHeight(null)
      setAddPopoverLeftPosition(null)
      setAdding(true)
    }
  }

  const has_selection = display_selected_items.length > 0
  const displayed_count = is_ready ? selected_items.length : last_ready_count_ref.current

  useLayoutEffect(() => {
    if (embedded) {
      setStickerScrollHeight(null)
      return
    }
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
      if (bottoms.length <= VISIBLE_STICKER_ROW_COUNT) {
        setStickerScrollHeight(null)
        return
      }
      const padding_bottom = Number.parseFloat(
        window.getComputedStyle(list_element).paddingBottom,
      ) || 0
      setStickerScrollHeight(Math.ceil(bottoms[VISIBLE_STICKER_ROW_COUNT - 1] + padding_bottom))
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
  }, [adding, displayed_count, embedded, selected_options, view_id])

  if (!has_selection || displayed_count === 0) {
    return null
  }

  const set_sticker_list_ref = (node: HTMLDivElement | null) => {
    sticker_list_ref.current = node
    if (embedded) {
      editor_ref.current = node
      add_region_ref.current = node
    }
  }

  const editor_content = (
    <>
          <div
            ref={set_sticker_list_ref}
            className={`sidebar-tag-stickers${embedded ? ' is-embedded' : ''}${!embedded && sticker_scroll_height !== null ? ' is-scrolling' : ''}`}
            style={embedded || sticker_scroll_height === null ? undefined : {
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
                  add_popover_max_height === null ? '' : 'is-scrolling',
                  add_popover_placement === null
                    ? 'is-measuring'
                    : add_popover_placement === 'below'
                      ? 'is-below'
                      : add_popover_placement === 'left'
                        ? 'is-left'
                      : '',
                ].filter(Boolean).join(' ')}
                style={{
                  ...(add_popover_left_position ?? {}),
                  ...(add_popover_max_height === null ? {} : {
                    maxHeight: `${add_popover_max_height}px`,
                  }),
                }}
                role="dialog"
                aria-label="添加标签"
              >
                <TagSearchPicker
                  selected_tag_ids={selected_options.map(option => option.value)}
                  exclude_selected
                  auto_focus={add_popover_placement !== null}
                  placeholder="搜索或输入新标签…"
                  aria_label="搜索或创建标签"
                  on_pick={tag => add_option(to_sidebar_option(tag, true))}
                  on_create={tag_name => { void create_tag_and_apply(tag_name) }}
                  on_escape={close_add_menu}
                />
              </div>
            )}
    </>
  )

  if (embedded) {
    return editor_content
  }

  return (
    <div
      ref={editor_ref}
      className={`sidebar-selection-floating${is_coverflow ? ' is-coverflow' : ''}`}
      aria-label="已选项目的标签"
      style={selection_center_x === null ? undefined : { left: selection_center_x }}
    >
      <div ref={add_region_ref} className="selected-content">
        {editor_content}
      </div>
    </div>
  )
}
