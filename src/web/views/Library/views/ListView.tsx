import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual'
import { align_window_to_anchor } from '../shared/anchor-scroll'

import { item_tag_ids } from '../../../../shared/item'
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
import type { LibraryViewProps } from '../types'
import './ListView.scss'

function ListBook({
  item,
  quick_tags,
  selected,
  multi_select,
  menu_open,
  menu_point,
  actions,
  item_drag_enabled = false,
}: {
  item: Item
  quick_tags: LibraryViewProps['quick_tags']
  selected: boolean
  multi_select: boolean
  menu_open: boolean
  menu_point: LibraryViewProps['menu_point']
  actions: LibraryViewProps['actions']
  item_drag_enabled?: boolean
}) {
  const cover_ref = useRef<CoverShowerHandle>(null)
  const more_button_ref = useRef<HTMLDivElement>(null)
  const download_label = get_download_label(item)
  const has_children = item.children.length > 0
  const tag_info = useLibraryTagInfo()
  const cover_shower_kind = tag_info === null
    ? null
    : resolveCoverShower(item, tag_info, 'list')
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
      className={`library-list-item ${selected ? 'is-selected' : ''}`}
      data-library-item-id={item.id}
      {...interaction}
    >
      {cover_shower_kind !== null && (
        <CoverShower
          ref={cover_ref}
          item={item}
          kind={cover_shower_kind}
          layout="list"
        />
      )}

      <div className="library-list-body">
        <div className="library-list-title">{item.title}</div>
        <div className="library-list-meta">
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
      </div>

      {
        menu_open && (
          <ItemMenu
            gallery={cover_shower_kind === 'gallery'}
            item_role={item.role}
            anchor_ref={more_button_ref}
            point={menu_point}
            item_id={item.id}
            item_title={item.title}
            has_children={has_children}
            download_label={download_label}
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

export default function ListView({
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
  const list_ref = useRef<HTMLDivElement>(null)
  const [scroll_margin, setScrollMargin] = useState<number | null>(null)
  const [scroll_parent, setScrollParent] = useState<HTMLElement | null>(null)

  useLayoutEffect(() => {
    function measure() {
      const list = list_ref.current
      if (list === null) {
        return
      }
      let next_scroll_parent: HTMLElement | null = null
      for (
        let ancestor = list.parentElement;
        ancestor !== null && ancestor !== document.body;
        ancestor = ancestor.parentElement
      ) {
        const overflow_y = window.getComputedStyle(ancestor).overflowY
        if (overflow_y === 'auto' || overflow_y === 'scroll') {
          next_scroll_parent = ancestor
          break
        }
      }
      const next = next_scroll_parent === null
        ? list.getBoundingClientRect().top + window.scrollY
        : list.getBoundingClientRect().top
          - next_scroll_parent.getBoundingClientRect().top
          + next_scroll_parent.scrollTop
      setScrollMargin(current => current === next ? current : next)
      setScrollParent(current => current === next_scroll_parent ? current : next_scroll_parent)
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (list_ref.current) observer.observe(list_ref.current)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const virtualizer_options = {
    count: items.length,
    estimateSize: () => 80,
    gap: 2,
    overscan: 6,
    scrollMargin: scroll_margin ?? 0,
    getItemKey: (index: number) => items[index]?.id ?? index,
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
    if (restore_anchor === null || scroll_margin === null) {
      return
    }
    const index = items.findIndex(item => item.id === restore_anchor.item_id)
    if (index === -1) {
      return
    }
    let cancel_alignment: (() => void) | null = null
    virtualizer.scrollToIndex(index, {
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
  }, [items, restore_anchor, scroll_margin, virtualizer])

  const only_selected_id = selected_id_list.length === 1
    ? selected_id_list[0]
    : null
  useEffect(() => {
    if (only_selected_id === null || restore_anchor !== null) {
      return
    }
    const index = items.findIndex(item => item.id === only_selected_id)
    if (index === -1) {
      return
    }
    if (
      virtualizer.getVirtualItems().some(item => item.index === index)
    ) {
      return
    }
    virtualizer.scrollToIndex(index, { align: 'auto' })
  }, [items, only_selected_id, restore_anchor, virtualizer])

  const virtual_items = virtualizer.getVirtualItems()
  const is_virtualized = virtual_items.length < items.length
  return (
    <div
      ref={list_ref}
      className={`library-list${is_virtualized ? ' is-virtualized' : ''}`}
      style={is_virtualized ? { height: virtualizer.getTotalSize() } : undefined}
    >
      {virtual_items.map(virtual_item => {
        const item = items[virtual_item.index]
        if (item === undefined) {
          return null
        }
        return (
          <div
            key={virtual_item.key}
            ref={virtualizer.measureElement}
            data-index={virtual_item.index}
            className="library-list-virtual-row"
            style={{
              transform: `translateY(${virtual_item.start - (scroll_margin ?? 0)}px)`,
            }}
          >
            <ListBook
              item={item}
              quick_tags={quick_tags}
              selected={selected_id_list.includes(item.id)}
              multi_select={multi_select}
              menu_open={menu_item_id === item.id}
              menu_point={menu_point}
              actions={actions}
              item_drag_enabled={item_drag_enabled}
            />
          </div>
        )
      })}
    </div>
  )
}
