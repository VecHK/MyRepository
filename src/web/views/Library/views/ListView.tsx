import { useRef, type CSSProperties } from 'react'

import type { Item } from 'server/core/Item'
import { getBookDepth } from '../display'
import ItemMenu from '../ItemMenu'
import {
  download_item_as_tar,
  download_single_item,
  get_download_label,
} from '../shared/download'
import ItemMoreButton from '../shared/ItemMoreButton'
import ReadingStatus from '../shared/ReadingStatus'
import { useBookCover } from '../shared/useBookCover'
import { useItemInteraction } from '../shared/useItemInteraction'
import type { LibraryViewProps } from '../types'
import './ListView.scss'

function ListBook({
  item,
  selected,
  multi_select,
  menu_open,
  actions,
}: {
  item: Item
  selected: boolean
  multi_select: boolean
  menu_open: boolean
  actions: LibraryViewProps['actions']
}) {
  const { cover_ref, thumb, thumb_loaded, get_click_event } = useBookCover(item)
  const more_button_ref = useRef<HTMLButtonElement>(null)
  const download_label = get_download_label(item)
  const has_children = Array.isArray(item.original) && item.original.length > 0
  const interaction = useItemInteraction({
    item_id: item.id,
    multi_select,
    open_item: () => {
      const event = get_click_event()
      if (event !== null) {
        actions.onClickCover(event, item.id)
      }
    },
    on_select_only: actions.onSelectOnly,
    on_toggle_select: actions.onToggleSelect,
  })

  return (
    <article
      className={`library-list-item ${selected ? 'is-selected' : ''}`}
      style={{ '--book-depth': getBookDepth(item) } as CSSProperties}
      {...interaction}
    >
      <div
        className="library-list-cover"
        ref={cover_ref}
        title={item.title}
      >
        {
          item.cover === null
            ? <div className="library-list-cover-placeholder" />
            : (
              <img
                className={`library-list-cover-image ${has_children ? 'has-children' : 'single-item'}`}
                alt={item.title}
                src={thumb}
                style={{ opacity: thumb_loaded ? 1 : 0 }}
              />
            )
        }
      </div>

      <div className="library-list-body">
        <div className="library-list-title">{item.title}</div>
        <div className="library-list-meta">
          <ReadingStatus item={item} />
          <div className="library-item-actions">
            <ItemMoreButton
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
            anchor_ref={more_button_ref}
            download_label={download_label}
            on_download={() => {
              if (download_label === '下载为tar') {
                void download_item_as_tar(item)
              } else {
                download_single_item(item)
              }
            }}
            on_rename={() => actions.onRename(item)}
            on_close={actions.onCloseMenu}
          />
        )
      }
    </article>
  )
}

export default function ListView({
  items,
  selected_id_list,
  multi_select,
  menu_item_id,
  actions,
}: LibraryViewProps) {
  return (
    <div className="library-list">
      {items.map(item => (
        <ListBook
          key={item.id}
          item={item}
          selected={selected_id_list.includes(item.id)}
          multi_select={multi_select}
          menu_open={menu_item_id === item.id}
          actions={actions}
        />
      ))}
    </div>
  )
}
