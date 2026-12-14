import { type CSSProperties } from 'react'

import type { Item } from 'server/core/Item'
import { getBookDepth } from '../Library/display'
import { useBookCover } from '../Library/shared/useBookCover'
import type { CoverClickEvent } from '../Library/types'

export default function HomeRackBook({
  item,
  onOpen,
}: {
  item: Item
  onOpen: (item: Item, event: CoverClickEvent) => void
}) {
  const { cover_ref, thumb, thumb_loaded, has_display_cover, get_click_event } = useBookCover(item)
  const has_children = Array.isArray(item.original) && item.original.length > 0

  return (
    <article
      className="home-rack-book"
      style={{ '--book-depth': getBookDepth(item) } as CSSProperties}
    >
      <div
        className="home-rack-book-cover"
        ref={cover_ref}
        title={item.title}
        onClick={() => {
          const event = get_click_event()
          if (event !== null) {
            onOpen(item, event)
          }
        }}
      >
        {
          !has_display_cover
            ? <div className="home-rack-book-cover-placeholder" />
            : (
              <img
                className={has_children ? 'has-children' : 'single-item'}
                alt={item.title}
                src={thumb}
                style={{ opacity: thumb_loaded ? 1 : 0 }}
              />
            )
        }
      </div>
    </article>
  )
}
