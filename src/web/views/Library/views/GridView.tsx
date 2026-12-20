import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual'
import { align_window_to_anchor } from '../shared/anchor-scroll'

import type { Item } from 'server/core/Item'
import ItemMenu from '../ItemMenu'
import CoverShower from '../cover-shower/CoverShower'
import type { CoverShowerHandle } from '../cover-shower/CoverShower'
import { resolveCoverShower } from '../cover-shower/selection'
import {
  download_item_as_tar,
  download_single_item,
  get_download_label,
} from '../shared/download'
import ItemMoreButton from '../shared/ItemMoreButton'
import ParentItemButton from '../shared/ParentItemButton'
import ItemQuickTags from '../shared/ItemQuickTags'
import { useLibraryTagInfo } from '../shared/LibraryTagContext'
import { hasRelatedTag } from '../shared/related-items'
import RelatedItemsLink from '../shared/RelatedItemsLink'
import { useItemInteraction } from '../shared/useItemInteraction'
import type { LibraryViewProps } from '../types'
import './GridView.scss'

function GridBook({
  item,
  quick_tags,
  selected,
  multi_select,
  menu_open,
  menu_point,
  actions,
}: {
  item: Item
  quick_tags: LibraryViewProps['quick_tags']
  selected: boolean
  multi_select: boolean
  menu_open: boolean
  menu_point: LibraryViewProps['menu_point']
  actions: LibraryViewProps['actions']
}) {
  const cover_ref = useRef<CoverShowerHandle>(null)
  const more_button_ref = useRef<HTMLDivElement>(null)
  const download_label = get_download_label(item)
  const has_children = Array.isArray(item.original) && item.original.length > 0
  const tag_info = useLibraryTagInfo()
  const cover_shower_kind = tag_info === null
    ? null
    : resolveCoverShower(item, tag_info, 'grid')
  const has_related_tags = (
    tag_info !== null &&
    hasRelatedTag(item.tags, tag_info.related_tag_ids)
  )

  function open_item() {
    if (cover_shower_kind === 'gallery') {
      actions.onOpenGalleryItems(item)
      return
    }
    const event = cover_ref.current?.get_click_event() ?? null
    if (event !== null) {
      actions.onClickCover(event, item.id)
    }
  }

  const interaction = useItemInteraction({
    item_id: item.id,
    multi_select,
    open_item,
    on_select_only: actions.onSelectOnly,
    on_toggle_select: actions.onToggleSelect,
    on_open_context_menu: point => actions.onOpenMenu(item.id, point),
  })

  return (
    <article
      className={`library-grid-item ${selected ? 'is-selected' : ''}`}
      data-library-item-id={item.id}
      {...interaction}
    >
      {cover_shower_kind !== null && (
        <CoverShower
          ref={cover_ref}
          item={item}
          kind={cover_shower_kind}
          layout="grid"
        />
      )}

      <div className="library-grid-body">
        <ItemQuickTags quick_tags={quick_tags} item_tags={item.tags} />
        <div className="library-item-actions">
          {has_related_tags && (
            <RelatedItemsLink
              item={item}
              on_open={() => actions.onOpenRelatedItems(item)}
            />
          )}
          {item.parent !== null && (
            <ParentItemButton parent_id={item.parent} />
          )}
          <ItemMoreButton
            ref={more_button_ref}
            open={menu_open}
            on_open={() => actions.onOpenMenu(item.id)}
            on_close={actions.onCloseMenu}
          />
        </div>
      </div>

      {
        menu_open && (
          <ItemMenu
            anchor_ref={more_button_ref}
            point={menu_point}
            item_id={item.id}
            item_title={item.title}
            has_children={has_children}
            download_label={download_label}
            dates={item}
            quick_tags={quick_tags}
            item_tags={item.tags}
            on_toggle_tag={tag => actions.onToggleItemTag(item, tag)}
            has_related_tags={has_related_tags}
            on_open={open_item}
            on_open_related_items={() => actions.onOpenRelatedItems(item)}
            on_download={() => {
              if (download_label === '下载为tar') {
                void download_item_as_tar(item)
              } else {
                download_single_item(item)
              }
            }}
            on_rename={() => actions.onRename(item)}
            on_setup_book_texture={() => actions.onSetupBookTexture(item)}
            on_mark_readed={() => actions.onMarkReaded(item)}
            on_rebuild_thumb={() => actions.onRebuildThumb(item)}
            on_delete={() => actions.onDelete(item)}
            on_close={actions.onCloseMenu}
          />
        )
      }
    </article>
  )
}

export default function GridView({
  items,
  quick_tags,
  selected_id_list,
  multi_select,
  menu_item_id,
  menu_point,
  restore_anchor = null,
  on_anchor_restored,
  actions,
}: LibraryViewProps) {
  const grid_ref = useRef<HTMLDivElement>(null)
  const [grid_metrics, setGridMetrics] = useState({
    columns: 1,
    gap_x: 22,
    gap_y: 30,
    width: 0,
    ready: false,
  })
  const [scroll_margin, setScrollMargin] = useState<number | null>(null)
  const [scroll_parent, setScrollParent] = useState<HTMLElement | null>(null)
  const layout_anchor_ref = useRef<{
    item_id: Item['id']
    column_index: number
    columns: number
  } | null>(null)

  useLayoutEffect(() => {
    function measure() {
      const grid = grid_ref.current
      if (grid === null) {
        return
      }
      const width = grid.clientWidth
      const narrow = window.matchMedia('(max-width: 700px)').matches
      const min_width = narrow ? 135 : 160
      const gap_x = narrow ? 14 : 22
      const gap_y = narrow ? 24 : 30
      const columns = Math.max(1, Math.floor(
        (width + gap_x) / (min_width + gap_x),
      ))
      setGridMetrics(current => (
        current.columns === columns
        && current.gap_x === gap_x
        && current.gap_y === gap_y
        && current.width === width
        && current.ready
          ? current
          : { columns, gap_x, gap_y, width, ready: true }
      ))
      let next_scroll_parent: HTMLElement | null = null
      for (
        let ancestor = grid.parentElement;
        ancestor !== null && ancestor !== document.body;
        ancestor = ancestor.parentElement
      ) {
        const overflow_y = window.getComputedStyle(ancestor).overflowY
        if (overflow_y === 'auto' || overflow_y === 'scroll') {
          next_scroll_parent = ancestor
          break
        }
      }
      const next_margin = next_scroll_parent === null
        ? grid.getBoundingClientRect().top + window.scrollY
        : grid.getBoundingClientRect().top
          - next_scroll_parent.getBoundingClientRect().top
          + next_scroll_parent.scrollTop
      setScrollMargin(current => current === next_margin ? current : next_margin)
      setScrollParent(current => current === next_scroll_parent ? current : next_scroll_parent)
    }
    measure()
    window.addEventListener('resize', measure)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && grid_ref.current !== null) {
      observer = new ResizeObserver(measure)
      observer.observe(grid_ref.current)
    }
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [])

  const columns = grid_metrics.columns

  // A reload window starts at `after_id - 100`, which is not necessarily the
  // same column phase as the original list. Anchor records now carry the
  // item's visual column; using that item as a stable column reference keeps
  // every row membership intact while older pages are prepended around it.
  if (
    grid_metrics.ready
    && restore_anchor !== null
    && restore_anchor.column_index !== undefined
    && restore_anchor.column_index < columns
  ) {
    const current = layout_anchor_ref.current
    if (
      current === null
      || current.item_id !== restore_anchor.item_id
      || current.columns !== columns
    ) {
      layout_anchor_ref.current = {
        item_id: restore_anchor.item_id,
        column_index: restore_anchor.column_index,
        columns,
      }
    }
  }
  if (
    layout_anchor_ref.current !== null
    && layout_anchor_ref.current.columns !== columns
  ) {
    layout_anchor_ref.current = null
  }
  let grid_phase = 0
  if (layout_anchor_ref.current !== null) {
    const anchor_index = items.findIndex(
      item => item.id === layout_anchor_ref.current?.item_id,
    )
    if (anchor_index !== -1) {
      grid_phase = (
        (anchor_index - layout_anchor_ref.current.column_index) % columns
        + columns
      ) % columns
    }
  }
  const grid_rows = useMemo(() => {
    const rows: Item[][] = []
    if (grid_phase > 0) {
      // These items are the tail of a row whose beginning is outside the
      // loaded window; keep them at the right side of that clipped row.
      rows.push(items.slice(0, grid_phase))
    }
    for (let index = grid_phase; index < items.length; index += columns) {
      rows.push(items.slice(index, index + columns))
    }
    return rows
  }, [columns, grid_phase, items])
  const row_count = grid_rows.length
  const virtualizer_options = {
    count: row_count,
    estimateSize: () => 280,
    gap: grid_metrics.gap_y,
    overscan: 3,
    scrollMargin: scroll_margin ?? 0,
    getItemKey: (index: number) => grid_rows[index]?.[0]?.id ?? index,
  }
  // The virtualizer observes row heights with ResizeObserver and calls this
  // before applying its own scrollTop adjustment. A row whose top is before
  // the current scroll offset is treated as above the fold (even if it spans
  // the fold). While scrolling backward, however, new rows entering from the
  // top are being measured continuously; applying every delta then fights
  // trackpad inertia and can pin the scroll position. Do not apply those
  // corrections during that motion.
  const should_adjust_scroll_position = (
    item: { start: number },
    scroll_offset: number | null,
    scroll_direction: string | null,
  ) => (
    scroll_direction !== 'backward'
    && scroll_offset !== null
    && item.start < scroll_offset
  )
  const window_virtualizer = useWindowVirtualizer({
    ...virtualizer_options,
    enabled: scroll_parent === null,
  })
  const element_virtualizer = useVirtualizer({
    ...virtualizer_options,
    getScrollElement: () => scroll_parent,
    enabled: scroll_parent !== null,
  })
  window_virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    _delta,
    instance,
  ) => should_adjust_scroll_position(
    item,
    instance.scrollOffset,
    instance.scrollDirection,
  )
  element_virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    _delta,
    instance,
  ) => should_adjust_scroll_position(
    item,
    instance.scrollOffset,
    instance.scrollDirection,
  )
  const virtualizer = scroll_parent === null ? window_virtualizer : element_virtualizer

  const on_anchor_restored_ref = useRef(on_anchor_restored)
  on_anchor_restored_ref.current = on_anchor_restored
  useLayoutEffect(() => {
    if (
      restore_anchor === null
      || scroll_margin === null
      || !grid_metrics.ready
    ) {
      return
    }
    const row_index = grid_rows.findIndex(row => (
      row.some(item => item.id === restore_anchor.item_id)
    ))
    if (row_index === -1) {
      return
    }
    let cancel_alignment: (() => void) | null = null
    virtualizer.scrollToIndex(row_index, {
      align: 'start',
      onSettled: () => {
        cancel_alignment = align_window_to_anchor(
          restore_anchor,
          () => on_anchor_restored_ref.current?.(),
          scroll_parent ?? window,
        )
      },
    })
    return () => {
      cancel_alignment?.()
    }
  }, [grid_metrics.ready, grid_rows, restore_anchor, scroll_margin, virtualizer])

  const only_selected_id = selected_id_list.length === 1
    ? selected_id_list[0]
    : null
  useEffect(() => {
    if (only_selected_id === null || restore_anchor !== null) {
      return
    }
    const row_index = grid_rows.findIndex(row => (
      row.some(item => item.id === only_selected_id)
    ))
    if (row_index === -1) {
      return
    }
    if (
      virtualizer.getVirtualItems().some(item => item.index === row_index)
    ) {
      return
    }
    virtualizer.scrollToIndex(row_index, { align: 'auto' })
  }, [grid_rows, only_selected_id, restore_anchor, virtualizer])

  return (
    <div
      ref={grid_ref}
      className="library-grid is-virtualized"
      style={{
        height: virtualizer.getTotalSize(),
        rowGap: grid_metrics.gap_y,
      }}
    >
      {virtualizer.getVirtualItems().map(virtual_row => {
        const row_items = grid_rows[virtual_row.index] ?? []
        const leading_empty = virtual_row.index === 0 ? columns - grid_phase : 0
        return (
          <div
            key={virtual_row.key}
            ref={virtualizer.measureElement}
            data-index={virtual_row.index}
            className="library-grid-row"
            style={{
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              columnGap: grid_metrics.gap_x,
              transform: `translateY(${virtual_row.start - (scroll_margin ?? 0)}px)`,
            }}
          >
            {leading_empty > 0 && (
              <div
                key="grid-leading-empty"
                className="library-grid-leading-empty"
                style={{ gridColumn: `span ${leading_empty}` }}
                aria-hidden="true"
              />
            )}
            {row_items.map(item => (
              <GridBook
                key={item.id}
                item={item}
                quick_tags={quick_tags}
                selected={selected_id_list.includes(item.id)}
                multi_select={multi_select}
                menu_open={menu_item_id === item.id}
                menu_point={menu_point}
                actions={actions}
              />
            ))}
          </div>
        )
      })}
    </div>
  )
}
