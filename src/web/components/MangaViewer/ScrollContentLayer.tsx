import { useEffect } from 'react'
import type {
  MutableRefObject,
  RefObject,
  UIEventHandler,
} from 'react'

import type { ItemID } from '../../../shared/item'
import type { PageDirection } from 'web/utils/page-direction'
import {
  getPageImageFilterStyle,
  type InkColorTheme,
  type PageBackgroundTheme,
} from './reader-color'
import type { ViewerImage } from './types'

type Props = {
  viewer_ref: RefObject<HTMLDivElement>
  page_refs: MutableRefObject<Map<ItemID, HTMLImageElement>>
  offset_table: MutableRefObject<Record<ItemID, number>>
  images: ViewerImage[]
  src_table: Record<ItemID, string>
  direction: PageDirection
  page_background: PageBackgroundTheme
  ink_color: InkColorTheme
  is_mono_page: (item_id: ItemID) => boolean
  on_page_load: (item_id: ItemID, image: HTMLImageElement) => void
  on_scroll: UIEventHandler<HTMLDivElement>
}

export default function ScrollContentLayer({
  viewer_ref,
  page_refs,
  offset_table,
  images,
  src_table,
  direction,
  page_background,
  ink_color,
  is_mono_page,
  on_page_load,
  on_scroll,
}: Props) {
  useEffect(() => {
    const raf_id = window.requestAnimationFrame(() => {
      for (const [item_id, page] of page_refs.current) {
        offset_table.current[item_id] = page.getBoundingClientRect().x
      }
    })
    return () => window.cancelAnimationFrame(raf_id)
  }, [direction, images.length, offset_table, page_refs])

  return (
    <div
      className={`manga-scroll-layer is-${direction}`}
      ref={viewer_ref}
      onScroll={on_scroll}
    >
      {images.map(image => {
        return (
          <img
            key={image.id}
            ref={el => {
              if (el) {
                page_refs.current.set(image.id, el)
                offset_table.current[image.id] =
                  el.getBoundingClientRect().x
              } else {
                page_refs.current.delete(image.id)
                delete offset_table.current[image.id]
              }
            }}
            className="manga-page"
            data-item-id={image.id}
            src={src_table[image.id] || ''}
            onLoad={event => {
              on_page_load(image.id, event.currentTarget)
            }}
            style={{
              display: 'block',
              width: `${scaleHeight(window.innerHeight, image.width, image.height)}px`,
              height: '100vh',
              ...getPageImageFilterStyle(
                page_background,
                ink_color,
                is_mono_page(image.id),
              ),
            }}
          />
        )
      })}
    </div>
  )
}

function scaleHeight(scale_height: number, width: number, height: number) {
  if (height <= 0) {
    return 0
  }
  return scale_height * (width / height)
}
