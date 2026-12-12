import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import type { Item } from 'server/core/Item'
import { getBookDepth, getCoverRightInset } from '../display'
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
import './GridView.scss'

function GridBook({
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
  const cover_image_ref = useRef<HTMLImageElement>(null)
  const more_button_ref = useRef<HTMLDivElement>(null)
  const [cover_right_inset, setCoverRightInset] = useState(0)
  const download_label = get_download_label(item)
  const has_children = Array.isArray(item.original) && item.original.length > 0

  useLayoutEffect(() => {
    const frame = cover_ref.current
    const image = cover_image_ref.current
    if (frame === null || image === null) {
      setCoverRightInset(0)
      return
    }

    function update_inset() {
      if (frame === null || image === null) {
        return
      }
      const frame_rect = frame.getBoundingClientRect()
      const image_rect = image.getBoundingClientRect()
      setCoverRightInset(
        image_rect.width <= 0
          ? 0
          : getCoverRightInset(frame_rect.width, image_rect.width),
      )
    }

    update_inset()
    window.addEventListener('resize', update_inset)

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_inset)
      observer.observe(frame)
      observer.observe(image)
    }

    return () => {
      window.removeEventListener('resize', update_inset)
      observer?.disconnect()
    }
  }, [cover_ref, thumb_loaded])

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
      className={`library-grid-item ${selected ? 'is-selected' : ''}`}
      style={{
        '--book-depth': getBookDepth(item),
        '--cover-right-inset': `${cover_right_inset}px`,
      } as CSSProperties}
      {...interaction}
    >
      <div
        className="library-grid-cover"
        ref={cover_ref}
        title={item.title}
      >
        {
          item.cover === null
            ? <div className="library-grid-cover-placeholder" />
            : (
              <img
                ref={cover_image_ref}
                className={`library-grid-cover-image ${has_children ? 'has-children' : 'single-item'}`}
                alt={item.title}
                src={thumb}
                style={{ opacity: thumb_loaded ? 1 : 0 }}
              />
            )
        }
      </div>

      <div className="library-grid-body">
        <ReadingStatus item={item} />
        <div className="library-item-actions">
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
            download_label={download_label}
            dates={item}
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

export default function GridView({
  items,
  selected_id_list,
  multi_select,
  menu_item_id,
  actions,
}: LibraryViewProps) {
  return (
    <div className="library-grid">
      {items.map(item => (
        <GridBook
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
