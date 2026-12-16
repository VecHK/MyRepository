import type { CSSProperties } from 'react'

import type { CoverClickEvent } from '../Library/types'
import { useBookCover } from '../Library/shared/useBookCover'
import type { HomeRackBookPlacement } from './home-rack'

type RackBookStyle = CSSProperties & {
  '--rack-rotate-y': string
  '--rack-rotate-z': string
  '--rack-skew-y': string
  '--rack-scale': string
}

export default function HomeRackBook({
  placement,
  onOpen,
}: {
  placement: HomeRackBookPlacement
  onOpen: (item: HomeRackBookPlacement['item'], event: CoverClickEvent) => void
}) {
  const { item } = placement
  const { cover_ref, thumb, thumb_loaded, has_display_cover, get_click_event } = useBookCover(item)

  const style: RackBookStyle = {
    marginLeft: placement.margin_left,
    zIndex: placement.z_index,
    '--rack-rotate-y': `${placement.rotate_y}deg`,
    '--rack-rotate-z': `${placement.rotate_z}deg`,
    '--rack-skew-y': `${placement.skew_y}deg`,
    '--rack-scale': `${placement.scale}`,
  }

  return (
    <article
      className={`home-rack-book ${placement.is_front_overlap ? 'is-front-overlap' : ''}`}
      style={style}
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
