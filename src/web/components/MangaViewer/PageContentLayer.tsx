import { useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import {
  getPageTurnDelta,
  orderSpreadPagesForDirection,
  type ReaderDirection,
  type ReaderSpread,
} from './reader-layout'
import { getPointerZone, getSwipePageDelta } from './ui-controls'
import {
  getPageImageFilterStyle,
  type InkColorTheme,
  type PageBackgroundTheme,
} from './reader-color'
import type { ViewerImage } from './types'

type Props = {
  spread: ReaderSpread | undefined
  images: ViewerImage[]
  direction: ReaderDirection
  page_background: PageBackgroundTheme
  ink_color: InkColorTheme
  is_mono_page: (item_id: ViewerImage['id']) => boolean
  on_page_load: (item_id: ViewerImage['id'], image: HTMLImageElement) => void
  on_turn_page: (delta: -1 | 1) => void
}

type PointerStart = {
  x: number
  y: number
  pointer_type: string
  button: number
}

export default function PageContentLayer({
  spread,
  images,
  direction,
  page_background,
  ink_color,
  is_mono_page,
  on_page_load,
  on_turn_page,
}: Props) {
  const pointer_start_ref = useRef<PointerStart | null>(null)

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    pointer_start_ref.current = {
      x: event.clientX,
      y: event.clientY,
      pointer_type: event.pointerType,
      button: event.button,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const start = pointer_start_ref.current
    pointer_start_ref.current = null
    if (start === null) {
      return
    }

    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    const movement = Math.hypot(dx, dy)

    if (start.pointer_type === 'touch') {
      // 轻触由根层统一处理（中央切工具条、边缘翻页）；
      // 这里只处理翻页模式下的滑动手势。
      const swipe_delta = getSwipePageDelta(direction, dx, dy)
      if (swipe_delta !== 0) {
        on_turn_page(swipe_delta)
      }
      return
    }

    if (start.pointer_type !== 'mouse' || start.button !== 0) {
      return
    }
    if (movement > 5) {
      return
    }

    const zone = getPointerZone(event.clientX, window.innerWidth)
    const delta = getPageTurnDelta(direction, zone)
    if (delta !== 0) {
      on_turn_page(delta)
    }
  }

  function onPointerCancel() {
    pointer_start_ref.current = null
  }

  return (
    <div
      className="manga-page-layer"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {
        spread === undefined ? null : (
          <div className="manga-page-spread">
            {orderSpreadPagesForDirection(spread, direction).map(page => {
              const image = images[page.index]
              if (
                image === undefined ||
                image.failure !== null ||
                page.width <= 0 ||
                page.height <= 0
              ) {
                return (
                  <div
                    key={`failure-${page.index}`}
                    className="manga-page-failure"
                  >
                    {image?.failure ?? '图片无法显示'}
                  </div>
                )
              }
              return (
                <img
                  key={image.id}
                  className="manga-page"
                  data-item-id={image.id}
                  src={image.src}
                  draggable={false}
                  onLoad={event => {
                    on_page_load(image.id, event.currentTarget)
                  }}
                  style={{
                    width: `${page.width}px`,
                    height: `${page.height}px`,
                    maxWidth: 'none',
                    maxHeight: 'none',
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
    </div>
  )
}
