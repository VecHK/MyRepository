import type { Item } from 'server/core/Item'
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

  return (
    <article className="home-rack-book">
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
