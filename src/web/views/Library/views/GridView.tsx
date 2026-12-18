import { useRef } from 'react'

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
  actions,
}: LibraryViewProps) {
  return (
    <div className="library-grid">
      {items.map(item => (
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
}
