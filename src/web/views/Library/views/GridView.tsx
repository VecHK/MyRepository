import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual'
import { align_window_to_anchor } from '../shared/anchor-scroll'
import Spinner from '../../../components/Spinner'
import { GridMeasurementReadinessContext } from '../shared/grid-measurement-readiness'
import type { GridMeasurementReadiness } from '../shared/grid-measurement-readiness'
import { wait_for_grid_measurement } from '../shared/grid-measurement'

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
  measurement = false,
}: {
  item: Item
  quick_tags: LibraryViewProps['quick_tags']
  selected: boolean
  multi_select: boolean
  menu_open: boolean
  menu_point: LibraryViewProps['menu_point']
  actions: LibraryViewProps['actions']
  measurement?: boolean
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
      data-library-item-id={measurement ? undefined : item.id}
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

const GRID_PLACEHOLDER_HEIGHT = 300

type GridMeasuredRow = {
  key: string
  items: Item[]
  height: number
}

type PendingGridRows = {
  kind: 'replace' | 'before' | 'after'
  rows: Item[][]
  layout_key: string
  columns: number
  gap_x: number
  gap_y: number
}

type GridLayoutEntry = (
  | { kind: 'row'; key: string; items: Item[]; height: number }
  | { kind: 'placeholder'; key: string; height: number }
)

function chunk_grid_rows(items: Item[], columns: number): Item[][] {
  const rows: Item[][] = []
  for (let index = 0; index < items.length; index += columns) {
    rows.push(items.slice(index, index + columns))
  }
  return rows
}

function grid_row_key(items: Item[]): string {
  const first = items[0]
  const last = items[items.length - 1]
  return `grid-row:${first?.id ?? 'none'}:${last?.id ?? 'none'}:${items.length}`
}

function first_visible_grid_item(grid: HTMLElement | null): {
  item_id: Item['id']
  offset: number
} | null {
  if (grid === null) {
    return null
  }
  const viewport_top = 0
  const viewport_bottom = window.innerHeight
  let found: { item_id: Item['id']; offset: number; top: number } | null = null
  for (const element of Array.from(
    grid.querySelectorAll<HTMLElement>('.library-grid-item[data-library-item-id]'),
  )) {
    const rect = element.getBoundingClientRect()
    if (rect.bottom <= viewport_top || rect.top >= viewport_bottom) {
      continue
    }
    if (found === null || rect.top < found.top) {
      found = {
        item_id: Number(element.dataset.libraryItemId) as Item['id'],
        offset: rect.top,
        top: rect.top,
      }
    }
  }
  return found === null ? null : { item_id: found.item_id, offset: found.offset }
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
  is_loading_before = false,
  actions,
}: LibraryViewProps) {
  const grid_ref = useRef<HTMLDivElement>(null)
  const measure_host_ref = useRef<HTMLDivElement>(null)
  const [grid_metrics, setGridMetrics] = useState({
    columns: 1,
    gap_x: 22,
    gap_y: 30,
    width: 0,
    ready: false,
  })
  const [scroll_margin, setScrollMargin] = useState<number | null>(null)
  const [scroll_parent, setScrollParent] = useState<HTMLElement | null>(null)
  const [measured_rows, setMeasuredRows] = useState<GridMeasuredRow[]>([])
  const [pending_rows, setPendingRows] = useState<PendingGridRows | null>(null)
  const committed_layout_key_ref = useRef('')
  const readiness_ref = useRef<GridMeasurementReadiness>({ pending: new Set() })
  const previous_placeholder_ref = useRef(false)
  const placeholder_scroll_correction_ref = useRef<number | null>(null)
  const message_ref = useRef<HTMLDivElement>(null)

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
  const layout_key = grid_metrics.ready
    ? `${columns}:${grid_metrics.width}:${grid_metrics.gap_x}:${grid_metrics.gap_y}`
    : ''

  function make_pending(
    kind: PendingGridRows['kind'],
    group_items: Item[],
  ): PendingGridRows {
    return {
      kind,
      rows: chunk_grid_rows(group_items, columns),
      layout_key,
      columns,
      gap_x: grid_metrics.gap_x,
      gap_y: grid_metrics.gap_y,
    }
  }

  useEffect(() => {
    if (!grid_metrics.ready || pending_rows !== null) {
      return
    }
    const committed_items = measured_rows.flatMap(row => row.items)
    if (
      measured_rows.length > 0
      && committed_layout_key_ref.current !== layout_key
    ) {
      setPendingRows(make_pending('replace', items))
      return
    }
    if (committed_items.length === 0) {
      if (items.length > 0) {
        setPendingRows(make_pending('replace', items))
      }
      return
    }

    const old_first_id = committed_items[0].id
    const start = items.findIndex(item => item.id === old_first_id)
    const contained = start !== -1
      && items.length >= committed_items.length
      && committed_items.every(
        (item, index) => items[start + index]?.id === item.id,
      )
    if (!contained) {
      setPendingRows(make_pending('replace', items))
      return
    }
    if (start > 0) {
      setPendingRows(make_pending('before', items.slice(0, start)))
      return
    }
    const after = items.slice(start + committed_items.length)
    if (after.length > 0) {
      setPendingRows(make_pending('after', after))
    }
  }, [
    columns,
    grid_metrics.gap_x,
    grid_metrics.gap_y,
    grid_metrics.ready,
    grid_metrics.width,
    items,
    layout_key,
    measured_rows,
    pending_rows,
  ])

  useEffect(() => {
    const pending = pending_rows
    const host = measure_host_ref.current
    if (
      pending === null
      || host === null
      || !grid_metrics.ready
      || pending.layout_key !== layout_key
    ) {
      return
    }
    let cancelled = false
    void (async () => {
      const heights = await wait_for_grid_measurement(
        host,
        readiness_ref.current,
        () => cancelled,
      )
      if (
        cancelled
        || heights === null
        || heights.length !== pending.rows.length
      ) {
        return
      }
      const new_rows: GridMeasuredRow[] = pending.rows.map((row_items, index) => ({
        key: grid_row_key(row_items),
        items: row_items,
        height: heights[index],
      }))
      if (pending.kind === 'before') {
        const anchor = first_visible_grid_item(grid_ref.current)
        const group_height = heights.reduce((sum, height) => sum + height, 0)
          + Math.max(0, heights.length - 1) * pending.gap_y
        placeholder_scroll_correction_ref.current = anchor === null
          ? 0
          : group_height - GRID_PLACEHOLDER_HEIGHT
      }
      committed_layout_key_ref.current = pending.layout_key
      setMeasuredRows(current => {
        if (pending.kind === 'replace') {
          return new_rows
        }
        if (pending.kind === 'before') {
          return [...new_rows, ...current]
        }
        return [...current, ...new_rows]
      })
      setPendingRows(null)
    })()
    return () => {
      cancelled = true
    }
  }, [grid_metrics.ready, layout_key, pending_rows])

  const has_unmeasured_prefix = (
    measured_rows.length > 0
    && items[0]?.id !== measured_rows[0]?.items[0]?.id
  )
  const show_before_placeholder = (
    is_loading_before
    || pending_rows?.kind === 'before'
    || has_unmeasured_prefix
  )

  const layout_entries = useMemo<GridLayoutEntry[]>(() => {
    const entries: GridLayoutEntry[] = []
    if (show_before_placeholder) {
      entries.push({
        kind: 'placeholder',
        key: 'grid-before-placeholder',
        height: GRID_PLACEHOLDER_HEIGHT,
      })
    }
    for (const row of measured_rows) {
      entries.push({
        kind: 'row',
        key: row.key,
        items: row.items,
        height: row.height,
      })
    }
    return entries
  }, [measured_rows, show_before_placeholder])

  const virtualizer_options = {
    count: layout_entries.length,
    estimateSize: (index: number) => layout_entries[index]?.height ?? 0,
    gap: grid_metrics.gap_y,
    overscan: 3,
    scrollMargin: scroll_margin ?? 0,
    getItemKey: (index: number) => layout_entries[index]?.key ?? index,
  }
  const window_virtualizer = useWindowVirtualizer({
    ...virtualizer_options,
    enabled: scroll_parent === null,
  })
  const element_virtualizer = useVirtualizer({
    ...virtualizer_options,
    getScrollElement: () => scroll_parent,
    enabled: scroll_parent !== null,
  })
  const virtualizer = scroll_parent === null ? window_virtualizer : element_virtualizer

  function scroll_by(delta: number): void {
    if (delta === 0) {
      return
    }
    if (scroll_parent !== null) {
      scroll_parent.scrollBy(0, delta)
    } else {
      window.scrollBy(0, delta)
    }
  }

  useLayoutEffect(() => {
    const was = previous_placeholder_ref.current
    previous_placeholder_ref.current = show_before_placeholder
    if (was === show_before_placeholder) {
      return
    }
    if (show_before_placeholder) {
      // The virtualizer also inserts a gap between the new placeholder and
      // the first real row, so include it in the offset compensation.
      scroll_by(GRID_PLACEHOLDER_HEIGHT + grid_metrics.gap_y)
      return
    }
    const correction = placeholder_scroll_correction_ref.current
    placeholder_scroll_correction_ref.current = null
    if (correction !== null) {
      scroll_by(correction)
    } else {
      // The request was cancelled or failed before a measured row replaced
      // the placeholder. Put the anchored items back where they were.
      scroll_by(-GRID_PLACEHOLDER_HEIGHT)
    }
  }, [grid_metrics.gap_y, scroll_parent, show_before_placeholder])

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
    const entry_index = layout_entries.findIndex(entry => (
      entry.kind === 'row'
      && entry.items.some(item => item.id === restore_anchor.item_id)
    ))
    if (entry_index === -1) {
      return
    }
    let cancel_alignment: (() => void) | null = null
    virtualizer.scrollToIndex(entry_index, {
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
  }, [
    layout_entries,
    restore_anchor,
    scroll_margin,
    scroll_parent,
    virtualizer,
  ])

  const only_selected_id = selected_id_list.length === 1
    ? selected_id_list[0]
    : null
  useEffect(() => {
    if (only_selected_id === null || restore_anchor !== null) {
      return
    }
    const entry_index = layout_entries.findIndex(entry => (
      entry.kind === 'row'
      && entry.items.some(item => item.id === only_selected_id)
    ))
    if (entry_index === -1) {
      return
    }
    if (
      virtualizer.getVirtualItems().some(item => item.index === entry_index)
    ) {
      return
    }
    virtualizer.scrollToIndex(entry_index, { align: 'auto' })
  }, [
    layout_entries,
    only_selected_id,
    restore_anchor,
    virtualizer,
  ])

  const initial_measuring = (
    measured_rows.length === 0 && pending_rows?.kind === 'replace'
  )

  return (
    <>
      <div
        ref={grid_ref}
        className="library-grid is-virtualized"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map(virtual_row => {
          const entry = layout_entries[virtual_row.index]
          if (entry === undefined) {
            return null
          }
          if (entry.kind === 'placeholder') {
            return (
              <div
                key={virtual_row.key}
                data-grid-library-placeholder="before"
                className="library-grid-placeholder"
                style={{
                  height: virtual_row.size,
                  transform: `translateY(${virtual_row.start - (scroll_margin ?? 0)}px)`,
                }}
              >
                <Spinner />
                <span>正在准备更多项目…</span>
              </div>
            )
          }
          return (
            <div
              key={virtual_row.key}
              data-grid-row-key={entry.key}
              className="library-grid-row"
              style={{
                height: virtual_row.size,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                columnGap: grid_metrics.gap_x,
                transform: `translateY(${virtual_row.start - (scroll_margin ?? 0)}px)`,
              }}
            >
              {entry.items.map(item => (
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

      {initial_measuring && (
        <div ref={message_ref} className="library-grid-loading">
          <Spinner />
        </div>
      )}

      {pending_rows !== null && (
        <GridMeasurementReadinessContext.Provider value={readiness_ref.current}>
          <div
            ref={measure_host_ref}
            className="library-grid-measure-host"
            style={{ width: grid_metrics.width }}
            aria-hidden="true"
          >
            {pending_rows.rows.map((row_items, index) => (
              <div
                key={index}
                data-grid-measure-row={index}
                className="library-grid-measure-row"
                style={{
                  gridTemplateColumns: `repeat(${pending_rows.columns}, minmax(0, 1fr))`,
                  columnGap: pending_rows.gap_x,
                }}
              >
                {row_items.map(item => (
                  <GridBook
                    key={item.id}
                    item={item}
                    quick_tags={quick_tags}
                    selected={selected_id_list.includes(item.id)}
                    multi_select={multi_select}
                    menu_open={false}
                    menu_point={null}
                    actions={actions}
                    measurement
                  />
                ))}
              </div>
            ))}
          </div>
        </GridMeasurementReadinessContext.Provider>
      )}
    </>
  )
}
