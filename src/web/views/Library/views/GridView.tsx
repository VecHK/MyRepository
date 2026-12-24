import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { item_tag_ids } from '../../../../shared/item'
import type { CSSProperties } from 'react'
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual'

import type { Item } from '../../../../shared/item'
import ItemMenu from '../ItemMenu'
import CoverShower from '../cover-shower/CoverShower'
import type { CoverShowerHandle } from '../cover-shower/CoverShower'
import { resolveCoverShower } from '../cover-shower/selection'
import {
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
import { set_item_drag_data } from '../shared/item-drag'
import { GridMeasurementReadinessContext } from '../shared/grid-measurement-readiness'
import type { GridMeasurementReadiness } from '../shared/grid-measurement-readiness'
import { wait_for_grid_measurement } from '../shared/grid-measurement'
import type { LibraryViewProps } from '../types'
import './GridView.scss'

export function GridBook({
  item,
  quick_tags,
  selected,
  multi_select,
  menu_open,
  menu_point,
  actions,
  item_drag_enabled = false,
  measurement = false,
  omit_item_id_data = false,
  style,
}: {
  item: Item
  quick_tags: LibraryViewProps['quick_tags']
  selected: boolean
  multi_select: boolean
  menu_open: boolean
  menu_point: LibraryViewProps['menu_point']
  actions: LibraryViewProps['actions']
  item_drag_enabled?: boolean
  measurement?: boolean
  omit_item_id_data?: boolean
  style?: CSSProperties
}) {
  const cover_ref = useRef<CoverShowerHandle>(null)
  const more_button_ref = useRef<HTMLDivElement>(null)
  const download_label = get_download_label(item)
  const has_children = item.children.length > 0
  const tag_info = useLibraryTagInfo()
  const cover_shower_kind = tag_info === null
    ? null
    : resolveCoverShower(item, tag_info, 'grid')
  const has_related_tags = (
    tag_info !== null &&
    hasRelatedTag(item_tag_ids(item), tag_info.related_tag_ids)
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
    item_drag_enabled,
    on_drag_start: event => set_item_drag_data(event.dataTransfer, item),
  })

  return (
    <article
      className={`library-grid-item ${selected ? 'is-selected' : ''}`}
      data-library-item-id={measurement || omit_item_id_data ? undefined : item.id}
      style={style}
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
        <ItemQuickTags quick_tags={quick_tags} item_tags={item_tag_ids(item)} />
        <div className="library-item-actions">
          {has_related_tags && (
            <RelatedItemsLink
              item={item}
              on_open={() => actions.onOpenRelatedItems(item)}
            />
          )}
          {item.parent_id !== null && (
            <ParentItemButton parent_id={item.parent_id} />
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
            item_role={item.role}
            anchor_ref={more_button_ref}
            point={menu_point}
            item_id={item.id}
            item_title={item.title}
            has_children={has_children}
            download_label={download_label}
            dates={item}
            quick_tags={quick_tags}
            item_tags={item_tag_ids(item)}
            on_toggle_tag={tag => actions.onToggleItemTag(item, tag)}
            has_related_tags={has_related_tags}
            on_open={open_item}
            on_open_related_items={() => actions.onOpenRelatedItems(item)}
            on_browse_children={() => actions.onBrowseChildren(item)}
            on_download={point => {
              if (download_label === '导出') {
                actions.onDownloadTar(item, point)
              } else {
                download_single_item(item)
              }
            }}
            on_rename={point => actions.onRename(item, point)}
            on_setup_book_texture={() => actions.onSetupBookTexture(item)}
            on_mark_readed={() => actions.onMarkReaded(item)}
            on_view_raw_data={() => actions.onViewRawData(item)}
            on_delete={(point, message) => actions.onDelete(item, point, message)}
            on_close={actions.onCloseMenu}
          />
        )
      }
    </article>
  )
}

const GRID_SHADOW_PLACEHOLDER_HEIGHT = 280

type GridRowModel = {
  key: string
  items: Item[]
  leading_empty: number
}

type GridRowMeasurement = {
  height: number
  layout_key: string
  item_sizes: Array<{ width: number; height: number }>
}

type GridLayoutEntry = GridRowModel & {
  kind: 'row' | 'placeholder'
  height: number
  item_sizes?: Array<{ width: number; height: number }>
}

type GridShadowResult = {
  batch_key: string
  rows: Record<string, GridRowMeasurement>
}

function grid_row_key(items: Item[]): string {
  return `grid-row:${items.map(item => item.id).join(',')}`
}

type GridLayoutAnchor = {
  item_id: Item['id']
  column_index: number
  columns: number
}

function build_grid_row_models(
  items: Item[],
  columns: number,
  phase: number,
): GridRowModel[] {
  const rows: Item[][] = []
  if (phase > 0) {
    rows.push(items.slice(0, phase))
  }
  for (let index = phase; index < items.length; index += columns) {
    rows.push(items.slice(index, index + columns))
  }
  return rows.map((row_items, index) => ({
    key: grid_row_key(row_items),
    items: row_items,
    leading_empty: index === 0 && phase > 0 ? columns - phase : 0,
  }))
}

function compute_grid_phase(
  items: Item[],
  columns: number,
  anchor: GridLayoutAnchor | null,
): number {
  if (anchor === null) {
    return 0
  }
  const index = items.findIndex(item => item.id === anchor.item_id)
  if (index === -1) {
    return 0
  }
  return ((index - anchor.column_index) % columns + columns) % columns
}

export default function GridView({
  items,
  quick_tags,
  selected_id_list,
  multi_select,
  menu_item_id,
  menu_point,
  item_drag_enabled,
  restore_anchor = null,
  on_anchor_restored,
  actions,
}: LibraryViewProps) {
  const grid_ref = useRef<HTMLDivElement>(null)
  const shadow_host_ref = useRef<HTMLDivElement>(null)
  const [grid_metrics, setGridMetrics] = useState({
    columns: 1,
    gap_x: 22,
    gap_y: 30,
    width: 0,
    ready: false,
  })
  const [scroll_margin, setScrollMargin] = useState<number | null>(null)
  const [scroll_parent, setScrollParent] = useState<HTMLElement | null>(null)
  const [shown_items, setShownItems] = useState(items)
  const [committed_measurements, setCommittedMeasurements] = useState<Record<string, GridRowMeasurement>>({})
  const [shadow_result, setShadowResult] = useState<GridShadowResult | null>(null)
  const [scroll_idle_tick, setScrollIdleTick] = useState(0)
  const last_scroll_at_ref = useRef(Number.NEGATIVE_INFINITY)
  const pending_scroll_delta_ref = useRef<number | null>(null)
  const pending_show_shift_ref = useRef<number | null>(null)
  const readiness_ref = useRef<GridMeasurementReadiness>({ pending: new Set() })
  const layout_anchor_ref = useRef<GridLayoutAnchor | null>(null)

  useEffect(() => {
    let timer: number | null = null
    function on_scroll() {
      last_scroll_at_ref.current = performance.now()
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      timer = window.setTimeout(() => {
        timer = null
        setScrollIdleTick(tick => tick + 1)
      }, 100)
    }
    window.addEventListener('scroll', on_scroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('scroll', on_scroll, { capture: true })
      if (timer !== null) {
        window.clearTimeout(timer)
      }
    }
  }, [])

  function is_scroll_idle(): boolean {
    return performance.now() - last_scroll_at_ref.current >= 100
  }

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
  const grid_phase = compute_grid_phase(
    shown_items,
    columns,
    layout_anchor_ref.current,
  )
  const grid_row_models = useMemo<GridRowModel[]>(() => (
    build_grid_row_models(shown_items, columns, grid_phase)
  ), [columns, grid_phase, shown_items])

  const layout_entries = useMemo<GridLayoutEntry[]>(() => (
    grid_row_models.map(row => {
      const measured = committed_measurements[row.key]
      if (
        measured !== undefined
        && measured.layout_key === layout_key
      ) {
        return {
          ...row,
          kind: 'row',
          height: measured.height,
          item_sizes: measured.item_sizes,
        }
      }
      return {
        ...row,
        kind: 'placeholder',
        height: GRID_SHADOW_PLACEHOLDER_HEIGHT,
      }
    })
  ), [committed_measurements, grid_row_models, layout_key])

  // New pages may arrive while the user is scrolling. Keep them out of the
  // visible list until a 100ms scroll-idle window has elapsed. When the
  // prepended placeholders are finally inserted, compensate the scroll once so
  // the row currently being viewed does not turn into the new topmost row.
  useLayoutEffect(() => {
    if (!is_scroll_idle() || shown_items === items) {
      return
    }
    const anchor_key = get_first_visible_row_key()
    if (anchor_key !== null) {
      const old_index = grid_row_models.findIndex(row => row.key === anchor_key)
      const anchor_item_id = old_index === -1
        ? undefined
        : grid_row_models[old_index]?.items[0]?.id
      if (old_index !== -1 && anchor_item_id !== undefined) {
        const new_phase = compute_grid_phase(
          items,
          columns,
          layout_anchor_ref.current,
        )
        const new_rows = build_grid_row_models(items, columns, new_phase)
        // The old first row may be a clipped row: the newly loaded items can
        // fill its leading empty cells, so row-key equality is not reliable.
        // Locate the new row by the anchor's first item and compare the
        // cumulative top offsets instead.
        const new_index = new_rows.findIndex(row => (
          row.items.some(item => item.id === anchor_item_id)
        ))
        if (new_index !== -1) {
          const old_heights = new Map(
            layout_entries.map(entry => [entry.key, entry.height]),
          )
          const new_height = (key: string): number => (
            old_heights.get(key) ?? GRID_SHADOW_PLACEHOLDER_HEIGHT
          )
          let old_top = 0
          for (let index = 0; index < old_index; index += 1) {
            const entry = layout_entries[index]
            if (entry === undefined) {
              continue
            }
            old_top += entry.height + grid_metrics.gap_y
          }
          let new_top = 0
          for (let index = 0; index < new_index; index += 1) {
            const row = new_rows[index]
            if (row === undefined) {
              continue
            }
            new_top += new_height(row.key) + grid_metrics.gap_y
          }
          pending_show_shift_ref.current = new_top - old_top
        }
      }
    }
    setShownItems(items)
  }, [columns, grid_metrics.gap_y, grid_row_models, items, layout_entries, scroll_idle_tick, shown_items])

  function get_first_visible_row_key(): string | null {
    const grid = grid_ref.current
    if (grid === null) {
      return null
    }
    const viewport_top = scroll_parent === null
      ? 0
      : scroll_parent.getBoundingClientRect().top
    const viewport_bottom = scroll_parent === null
      ? window.innerHeight
      : scroll_parent.getBoundingClientRect().bottom
    let best: { key: string; top: number } | null = null
    for (const row of Array.from(
      grid.querySelectorAll<HTMLElement>('[data-grid-row-key]'),
    )) {
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= viewport_top || rect.top >= viewport_bottom) {
        continue
      }
      const key = row.dataset.gridRowKey
      if (key === undefined) {
        continue
      }
      if (best === null || rect.top < best.top) {
        best = { key, top: rect.top }
      }
    }
    return best?.key ?? null
  }

  const pending_rows = useMemo(
    () => layout_entries.filter(entry => entry.kind === 'placeholder'),
    [layout_entries],
  )
  const shadow_batch_key = grid_metrics.ready && pending_rows.length > 0
    ? `${layout_key}|${pending_rows.map(entry => entry.key).join('|')}`
    : ''
  // Measure the shadow rows. They may finish at any time (including while the
  // user scrolls); the result is only recorded, never applied to the real list.
  useEffect(() => {
    const host = shadow_host_ref.current
    if (shadow_batch_key === '' || host === null) {
      return
    }
    let cancelled = false
    void wait_for_grid_measurement(
      host,
      readiness_ref.current,
      () => cancelled,
    ).then(heights => {
      if (cancelled || heights === null) {
        return
      }
      const row_nodes = Array.from(
        host.querySelectorAll<HTMLElement>('[data-grid-shadow-row]'),
      )
      if (row_nodes.length !== pending_rows.length) {
        return
      }
      const rows: Record<string, GridRowMeasurement> = {}
      for (const node of row_nodes) {
        const key = node.dataset.gridShadowRow
        if (key === undefined) {
          continue
        }
        rows[key] = {
          height: node.getBoundingClientRect().height,
          layout_key: layout_key,
          item_sizes: Array.from(
            node.querySelectorAll<HTMLElement>('.library-grid-item'),
          ).map(item_node => {
            const rect = item_node.getBoundingClientRect()
            return { width: rect.width, height: rect.height }
          }),
        }
      }
      setShadowResult({ batch_key: shadow_batch_key, rows })
    })
    return () => {
      cancelled = true
    }
  }, [layout_key, pending_rows, shadow_batch_key])

  const commit_key = shadow_result === null
    ? ''
    : shadow_result.batch_key
  useLayoutEffect(() => {
    if (
      shadow_result === null
      || commit_key !== shadow_batch_key
      || !is_scroll_idle()
    ) {
      return
    }
    const index_by_key = new Map(
      layout_entries.map((entry, index) => [entry.key, index]),
    )
    const anchor_key = get_first_visible_row_key()
    let scroll_adjustment = 0
    if (anchor_key !== null) {
      const anchor_index = index_by_key.get(anchor_key)
      if (anchor_index !== undefined) {
        for (let index = 0; index < anchor_index; index += 1) {
          const entry = layout_entries[index]
          if (entry === undefined) {
            continue
          }
          const next_height = shadow_result.rows[entry.key]?.height
          if (next_height !== undefined) {
            scroll_adjustment += next_height - entry.height
          }
        }
      }
    }
    pending_scroll_delta_ref.current = scroll_adjustment
    setCommittedMeasurements(current => ({
      ...current,
      ...shadow_result.rows,
    }))
    setShadowResult(null)
  }, [
    commit_key,
    layout_entries,
    scroll_idle_tick,
    scroll_parent,
    shadow_batch_key,
    shadow_result,
  ])

  function scroll_by(delta: number): void {
    if (Math.abs(delta) <= 0.5) {
      return
    }
    if (scroll_parent !== null) {
      scroll_parent.scrollBy(0, delta)
    } else {
      window.scrollBy(0, delta)
    }
  }

  useLayoutEffect(() => {
    const delta = pending_scroll_delta_ref.current
    if (delta === null) {
      return
    }
    pending_scroll_delta_ref.current = null
    scroll_by(delta)
  }, [layout_entries, scroll_parent])

  useLayoutEffect(() => {
    const shift = pending_show_shift_ref.current
    if (shift === null) {
      return
    }
    pending_show_shift_ref.current = null
    scroll_by(shift)
  }, [grid_row_models, scroll_parent])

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

  const on_anchor_restored_ref = useRef(on_anchor_restored)
  on_anchor_restored_ref.current = on_anchor_restored
  useLayoutEffect(() => {
    if (
      restore_anchor === null
      || !grid_metrics.ready
      || scroll_margin === null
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
    const offset_info = virtualizer.getOffsetForIndex(entry_index, 'start')
    if (offset_info === undefined) {
      return
    }
    // offset_info is the item's absolute scroll coordinate; a saved negative
    // viewport offset means the row starts above the viewport top.
    const target = Math.max(0, offset_info[0] - restore_anchor.offset)
    if (scroll_parent === null) {
      window.scrollTo({ top: target })
    } else {
      scroll_parent.scrollTo({ top: target })
    }
    on_anchor_restored_ref.current?.()
  }, [
    grid_metrics.ready,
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
    const row_index = layout_entries.findIndex(entry => (
      entry.items.some(item => item.id === only_selected_id)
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
  }, [layout_entries, only_selected_id, restore_anchor, virtualizer])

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
                data-grid-row-key={entry.key}
                className="library-grid-row library-grid-item-placeholder-row"
                style={{
                  height: virtual_row.size,
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  columnGap: grid_metrics.gap_x,
                  transform: `translateY(${virtual_row.start - (scroll_margin ?? 0)}px)`,
                }}
              >
                {entry.leading_empty > 0 && (
                  <div
                    className="library-grid-leading-empty"
                    style={{ gridColumn: `span ${entry.leading_empty}` }}
                    aria-hidden="true"
                  />
                )}
                {entry.items.map(item => (
                  <div
                    key={item.id}
                    className="library-grid-item-placeholder"
                    aria-label="内容加载中"
                  />
                ))}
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
              {entry.leading_empty > 0 && (
                <div
                  className="library-grid-leading-empty"
                  style={{ gridColumn: `span ${entry.leading_empty}` }}
                  aria-hidden="true"
                />
              )}
              {entry.items.map((item, index) => {
                const size = entry.item_sizes?.[index]
                return (
                  <GridBook
                    key={item.id}
                    item={item}
                    quick_tags={quick_tags}
                    selected={selected_id_list.includes(item.id)}
                    multi_select={multi_select}
                    menu_open={menu_item_id === item.id}
                    menu_point={menu_point}
                    actions={actions}
                    item_drag_enabled={item_drag_enabled}
                    style={size === undefined
                      ? undefined
                      : { width: size.width, height: size.height }}
                  />
                )
              })}
            </div>
          )
        })}
      </div>

      {shadow_batch_key !== '' && (
        <GridMeasurementReadinessContext.Provider value={readiness_ref.current}>
          <div
            ref={shadow_host_ref}
            className="library-grid-measure-host"
            style={{ width: grid_metrics.width }}
            aria-hidden="true"
          >
            {pending_rows.map(row => (
              <div
                key={row.key}
                data-grid-shadow-row={row.key}
                data-grid-measure-row={row.key}
                className="library-grid-measure-row"
                style={{
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  columnGap: grid_metrics.gap_x,
                }}
              >
                {row.leading_empty > 0 && (
                  <div
                    className="library-grid-leading-empty"
                    style={{ gridColumn: `span ${row.leading_empty}` }}
                    aria-hidden="true"
                  />
                )}
                {row.items.map(item => (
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
