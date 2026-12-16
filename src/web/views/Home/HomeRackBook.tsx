import type { CSSProperties } from 'react'

import type { CoverClickEvent } from '../Library/types'
import { useLibraryTagInfo } from '../Library/shared/LibraryTagContext'
import { useBookCover } from '../Library/shared/useBookCover'
import type { HomeRackBookPlacement } from './home-rack'
import {
  getRackBookBinding,
  getRackBookCurlCorner,
  getRackBookDirection,
  getRackBookStapleCount,
  isRackBookLandscape,
} from './rack-book-binding'

type RackBookStyle = CSSProperties & {
  '--rack-rotate-y': string
  '--rack-rotate-z': string
  '--rack-skew-y': string
  '--rack-scale': string
  '--rack-book-edge-width': string
}

export default function HomeRackBook({
  placement,
  onOpen,
}: {
  placement: HomeRackBookPlacement
  onOpen: (item: HomeRackBookPlacement['item'], event: CoverClickEvent) => void
}) {
  const { item } = placement
  const tag_info = useLibraryTagInfo()
  const direction = getRackBookDirection(item, tag_info?.type_names ?? null)
  const binding = getRackBookBinding(item)
  const landscape = isRackBookLandscape(item)
  const show_binding_details = !landscape && direction !== null
  const curl_corner = show_binding_details
    ? getRackBookCurlCorner(direction)
    : null
  const staple_count = show_binding_details
    ? getRackBookStapleCount(binding, direction)
    : 0
  const { cover_ref, thumb, thumb_loaded, has_display_cover, get_click_event } = useBookCover(item)

  const class_names = [
    'home-rack-book',
    placement.is_front_overlap ? 'is-front-overlap' : '',
    landscape ? 'is-plain-hardcover' : '',
    show_binding_details ? `is-${binding}` : '',
    direction !== null ? `is-${direction}` : '',
  ].filter(Boolean).join(' ')

  const style: RackBookStyle = {
    marginLeft: placement.margin_left,
    zIndex: placement.z_index,
    '--rack-rotate-y': `${placement.rotate_y}deg`,
    '--rack-rotate-z': `${placement.rotate_z}deg`,
    '--rack-skew-y': `${placement.skew_y}deg`,
    '--rack-scale': `${placement.scale}`,
    '--rack-book-edge-width': '2px',
  }

  return (
    <article className={class_names} style={style}>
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
        {show_binding_details && binding === 'no-spine' && (
          <div className="home-rack-book-edge" aria-hidden>
            {Array.from({ length: staple_count }, (_, index) => (
              <span
                key={index}
                className={`home-rack-book-staple is-${index === 0 ? 'top' : 'bottom'}`}
              />
            ))}
          </div>
        )}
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
        {show_binding_details && binding === 'spine' && (
          <div className="home-rack-book-impressions" aria-hidden />
        )}
        {curl_corner !== null && (
          <div className={`home-rack-book-curl is-${curl_corner}`} aria-hidden />
        )}
      </div>
    </article>
  )
}
