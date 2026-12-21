import type { Item } from '../../../shared/item'
import { getBookShadowStyle } from '../Bookshelf/book-shadow'
import ReadingStatus from '../Library/shared/ReadingStatus'
import { useBookCover } from '../Library/shared/useBookCover'
import type { CoverClickEvent } from '../Library/types'
import BookBindingFrame from '../Bookshelf/BookBindingFrame'

export default function HomeBook({
  item,
  onOpen,
}: {
  item: Item
  onOpen: (item: Item, event: CoverClickEvent) => void
}) {
  const { cover_ref, thumb, thumb_loaded, has_display_cover, get_click_event } = useBookCover(item)
  const shadow_style = getBookShadowStyle(item)

  return (
    <article className="home-book">
      <div
        className="home-book-cover"
        ref={cover_ref}
        title={item.title}
        onClick={() => {
          const event = get_click_event()
          if (event !== null) {
            onOpen(item, event)
          }
        }}
      >
        <BookBindingFrame item={item} layout="home">
          {
            !has_display_cover
              ? (
                <div
                  className="home-book-cover-placeholder book-binding-image"
                  style={shadow_style}
                />
              )
              : (
                <img
                  className="book-binding-image"
                  alt={item.title}
                  src={thumb}
                  style={{
                    opacity: thumb_loaded ? 1 : 0,
                    ...shadow_style,
                  }}
                />
              )
          }
        </BookBindingFrame>
      </div>
      <ReadingStatus item={item} />
    </article>
  )
}
