import { useContext, useEffect, useLayoutEffect, useRef, useState, type UIEvent } from 'react'

import type { Item, ItemID } from 'server/core/Item'

import { getBookTexture } from '../../Bookshelf/book-texture'
import { resolveCoverShower } from '../cover-shower/selection'
import CoverShower from '../cover-shower/CoverShower'
import type { CoverShowerHandle } from '../cover-shower/CoverShower'
import ItemMenu from '../ItemMenu'
import {
  download_single_item,
  get_download_label,
} from '../shared/download'
import { useLibraryTagInfo } from '../shared/LibraryTagContext'
import { hasRelatedTag } from '../shared/related-items'
import { set_item_drag_data } from '../shared/item-drag'
import type { LibraryViewProps } from '../types'
import { CoverFlowTagEditorContext } from '../coverflow-tag-editor-context'
import './CoverFlowView.scss'

function findActiveItem(items: Item[], selected: ItemID[]): Item | null {
  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const item = items.find(candidate => candidate.id === selected[index])
    if (item !== undefined) {
      return item
    }
  }
  return items[0] ?? null
}

export default function CoverFlowView({
  items,
  quick_tags,
  selected_id_list,
  multi_select,
  item_drag_enabled,
  preview_mode = false,
  onReachEnd,
  onReachStart,
  actions,
}: LibraryViewProps) {
  const tag_info = useLibraryTagInfo()
  const render_coverflow_tag_editor = useContext(CoverFlowTagEditorContext)
  const strip_ref = useRef<HTMLDivElement>(null)
  const preview_ref = useRef<CoverShowerHandle>(null)
  const sidebar_ref = useRef<HTMLElement>(null)
  const active_item = findActiveItem(items, selected_id_list)
  const active_kind = (
    active_item !== null && tag_info !== null
      ? resolveCoverShower(active_item, tag_info, 'coverflow')
      : null
  )
  const [scroll_left, setScrollLeft] = useState(0)
  const [strip_metrics, setStripMetrics] = useState({
    client_width: 0,
    padding_start: 0,
    padding_end: 0,
  })
  const COVERFLOW_ITEM_WIDTH = 76
  const COVERFLOW_ITEM_GAP = 10
  const COVERFLOW_OVERSCAN = 8

  function get_visible_strip_center(strip: HTMLElement) {
    const strip_rect = strip.getBoundingClientRect()
    const stage_rect = strip
      .closest('.coverflow-view')
      ?.querySelector('.coverflow-stage')
      ?.getBoundingClientRect()
    const left_sidebar = document.querySelector<HTMLElement>('.sidebar-float')
    const right_sidebar = sidebar_ref.current
    if (
      left_sidebar !== null
      && right_sidebar !== null
      && stage_rect !== undefined
      && stage_rect !== null
      && right_sidebar.getBoundingClientRect().left >= stage_rect.right - 1
    ) {
      // Two-column CoverFlow: use the midpoint between the two sidebars.
      const left = left_sidebar.getBoundingClientRect().right
      const right = right_sidebar.getBoundingClientRect().left
      return (left + right) / 2 - strip_rect.left
    }
    if (stage_rect !== undefined && stage_rect !== null) {
      // Narrow layout: the details sidebar is below the stage, so use the
      // stage's own center as the visible center.
      return (stage_rect.left + stage_rect.right) / 2 - strip_rect.left
    }
    return document.documentElement.clientWidth / 2 - strip_rect.left
  }

  useLayoutEffect(() => {
    function measure() {
      const strip = strip_ref.current
      if (strip === null) {
        return
      }
      // The desired center is the midpoint between the left sidebar and the
      // right details sidebar, not the center of the preview stage.
      const visible_center = get_visible_strip_center(strip)
      const next = {
        client_width: strip.clientWidth,
        // Add enough leading/trailing scroll space that the first and last
        // items can also be centered, not just items in the middle.
        padding_start: Math.max(0, visible_center - COVERFLOW_ITEM_WIDTH / 2),
        padding_end: Math.max(0, strip.clientWidth - visible_center - COVERFLOW_ITEM_WIDTH / 2),
      }
      setStripMetrics(current => (
        current.client_width === next.client_width
        && current.padding_start === next.padding_start
        && current.padding_end === next.padding_end
          ? current
          : next
      ))
    }
    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(measure)
    if (observer !== null && strip_ref.current !== null) {
      observer.observe(strip_ref.current)
    }
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [])

  const active_index = active_item === null
    ? -1
    : items.findIndex(item => item.id === active_item.id)
  const last_recentered_active_id_ref = useRef<ItemID | null>(null)
  useLayoutEffect(() => {
    if (
      active_item === null
      || active_index === -1
      || strip_metrics.client_width === 0
      || last_recentered_active_id_ref.current === active_item.id
    ) {
      return
    }
    const strip = strip_ref.current
    if (strip === null) {
      return
    }
    const is_first_recenter = last_recentered_active_id_ref.current === null
    last_recentered_active_id_ref.current = active_item.id
    const stride = COVERFLOW_ITEM_WIDTH + COVERFLOW_ITEM_GAP
    const center = (
      strip_metrics.padding_start
      + active_index * stride
      + COVERFLOW_ITEM_WIDTH / 2
    )
    // The desired center is the midpoint between the left sidebar and the
    // right details sidebar, not the center of the preview stage.
    const visible_center = get_visible_strip_center(strip)
    const max_scroll_left = Math.max(
      0,
      strip.scrollWidth - strip.clientWidth,
    )
    const next_left = Math.min(
      max_scroll_left,
      Math.max(0, center - visible_center),
    )
    if (is_first_recenter) {
      // Entry/reload restore must be direct, with no smooth-scroll animation.
      strip.scrollTo({ left: next_left, behavior: 'instant' })
      setScrollLeft(next_left)
    } else {
      // Only later user-driven active-item changes animate.
      strip.scrollTo({ left: next_left, behavior: 'smooth' })
    }
  }, [
    active_index,
    active_item,
    strip_metrics.client_width,
    strip_metrics.padding_start,
  ])

  const previous_first_item_id_ref = useRef<ItemID | null>(items[0]?.id ?? null)
  useLayoutEffect(() => {
    const previous_first = previous_first_item_id_ref.current
    const current_first = items[0]?.id ?? null
    previous_first_item_id_ref.current = current_first
    if (previous_first === null || current_first === null || previous_first === current_first) {
      return
    }
    const previous_index = items.findIndex(item => item.id === previous_first)
    const strip = strip_ref.current
    if (previous_index <= 0 || strip === null) {
      return
    }
    // Older items were prepended at the left of the virtual strip. Add their
    // width to scrollLeft in the same layout commit so the currently viewed
    // card stays under the cursor instead of the view jumping to the new start.
    const next_left = (
      strip.scrollLeft
      + previous_index * (COVERFLOW_ITEM_WIDTH + COVERFLOW_ITEM_GAP)
    )
    strip.scrollTo({ left: next_left, behavior: 'instant' })
    setScrollLeft(next_left)
  }, [items])

  const stride = COVERFLOW_ITEM_WIDTH + COVERFLOW_ITEM_GAP
  const first_visible = Math.max(
    0,
    Math.floor((scroll_left - strip_metrics.padding_start) / stride)
      - COVERFLOW_OVERSCAN,
  )
  const last_visible = Math.min(
    items.length,
    Math.ceil(
      (scroll_left + strip_metrics.client_width - strip_metrics.padding_start)
        / stride,
    ) + COVERFLOW_OVERSCAN,
  )
  const visible_items = items.slice(first_visible, last_visible)
  const track_width = Math.max(
    0,
    items.length * COVERFLOW_ITEM_WIDTH
      + Math.max(0, items.length - 1) * COVERFLOW_ITEM_GAP,
  )

  if (tag_info === null || active_item === null || active_kind === null) {
    return <></>
  }

  const has_children = (
    Array.isArray(active_item.original) && active_item.original.length > 0
  )
  const download_label = get_download_label(active_item)
  const has_related_tags = hasRelatedTag(
    active_item.tags,
    tag_info.related_tag_ids,
  )
  const selected_set = new Set(selected_id_list)
  const coverflow_tag_editor = preview_mode
    ? null
    : render_coverflow_tag_editor(active_item)

  function on_strip_scroll(event: UIEvent<HTMLDivElement>) {
    const strip = event.currentTarget
    setScrollLeft(strip.scrollLeft)
    const is_near_start = strip.scrollLeft <= strip.clientWidth * 2
    if (is_near_start) {
      onReachStart?.()
    }
    const is_near_end = (
      strip.scrollLeft + strip.clientWidth * 3 >= strip.scrollWidth
    )
    if (is_near_end) {
      onReachEnd?.()
    }
  }

  const open_active = () => {
    if (active_kind === 'gallery') {
      actions.onOpenGalleryItems(active_item)
      return
    }
    if (active_kind === 'book3d' && getBookTexture(active_item) === null) {
      actions.onSetupBookTexture(active_item)
      return
    }
    const event = preview_ref.current?.get_click_event() ?? null
    if (event !== null) {
      actions.onClickCover(event, active_item.id)
    }
  }

  return (
    <div className={`coverflow-view${preview_mode ? ' coverflow-view--preview' : ''}`}>
      <section className="coverflow-stage" aria-label="项目大预览">
        <div
          className="coverflow-preview"
          role="button"
          tabIndex={0}
          draggable={item_drag_enabled && active_item.parent === null}
          onDragStart={event => {
            if (!item_drag_enabled) {
              return
            }
            if (active_item.parent !== null) {
              event.preventDefault()
              return
            }
            set_item_drag_data(event.dataTransfer, active_item)
          }}
          onClick={open_active}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              open_active()
            }
          }}
        >
          <CoverShower
            key={active_item.id}
            ref={preview_ref}
            item={active_item}
            kind={active_kind}
            layout="coverflow"
          />
        </div>
      </section>

      <div className="coverflow-strip-shell">
        <div
          ref={strip_ref}
          className="coverflow-strip"
          role="group"
          aria-label="项目缩略条"
          style={{
            paddingLeft: strip_metrics.padding_start,
            paddingRight: strip_metrics.padding_end,
          }}
          onScroll={on_strip_scroll}
        >
          <div
            className="coverflow-strip-track"
            style={{ width: track_width }}
          >
            {visible_items.map((item, visible_index) => {
              const index = first_visible + visible_index
              const kind = resolveCoverShower(item, tag_info, 'list')
              const selected = selected_set.has(item.id)
              const active = item.id === active_item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  className={[
                    'coverflow-strip-item',
                    selected ? 'is-selected' : '',
                    active ? 'is-active' : '',
                  ].filter(Boolean).join(' ')}
                  data-library-item-id={item.id}
                  data-coverflow-item={item.id}
                  aria-label={`预览 ${item.title}`}
                  aria-pressed={selected}
                  aria-current={active ? 'true' : undefined}
                  style={{ left: index * stride }}
                  draggable={item_drag_enabled && item.parent === null}
                  onDragStart={event => {
                    if (!item_drag_enabled) {
                      return
                    }
                    if (item.parent !== null) {
                      event.preventDefault()
                      return
                    }
                    set_item_drag_data(event.dataTransfer, item)
                  }}
                  onClick={() => {
                    if (multi_select) {
                      actions.onToggleSelect(item.id)
                    } else {
                      actions.onSelectOnly(item.id)
                    }
                  }}
                >
                  <CoverShower item={item} kind={kind} layout="list" />
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {!preview_mode && (
        <aside ref={sidebar_ref} className="coverflow-sidebar" aria-label="当前项目">
          <h2 className="coverflow-sidebar-title">{active_item.title}</h2>
          <hr className="library-item-menu-divider" />
          <ItemMenu
            key={active_item.id}
            variant="sidebar"
            item_id={active_item.id}
            item_title={active_item.title}
            has_children={has_children}
            download_label={download_label}
            dates={active_item}
            quick_tags={quick_tags}
            item_tags={active_item.tags}
            on_open={open_active}
            has_related_tags={has_related_tags}
            on_open_related_items={() => actions.onOpenRelatedItems(active_item)}
            on_browse_children={() => actions.onBrowseChildren(active_item)}
            on_toggle_tag={tag => actions.onToggleItemTag(active_item, tag)}
            on_download={point => {
              if (download_label === '下载为tar') {
                actions.onDownloadTar(active_item, point)
              } else {
                download_single_item(active_item)
              }
            }}
            on_rename={point => actions.onRename(active_item, point)}
            on_setup_book_texture={() => actions.onSetupBookTexture(active_item)}
            on_mark_readed={() => actions.onMarkReaded(active_item)}
            on_rebuild_thumb={() => actions.onRebuildThumb(active_item)}
            on_view_raw_data={() => actions.onViewRawData(active_item)}
            on_delete={(point, message) => actions.onDelete(active_item, point, message)}
          />
          {coverflow_tag_editor !== null && (
            <div className="coverflow-tag-editor-slot">
              {coverflow_tag_editor}
            </div>
          )}
        </aside>
      )}
    </div>
  )
}
