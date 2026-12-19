import { useRef } from 'react'
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
} from 'react'

import {
  getPageTurnDelta,
  orderSpreadPagesForDirection,
  type ReaderDirection,
  type ReaderSpread,
  type SpreadPage,
} from './reader-layout'
import {
  PAGE_TURN_DURATION_MS,
  type PageTurnTransition,
} from './page-turn'
import {
  planPageTurn,
  type PageSlotRect,
  type PageTurnPlan,
} from './page-turn-layout'
import { getPointerZone, getSwipePageDelta } from './ui-controls'
import {
  getPageImageFilterStyle,
  type InkColorTheme,
  type PageBackgroundTheme,
} from './reader-color'
import type { ViewerImage } from './types'

const PAGE_TURN_CLICK_MOVE_TOLERANCE_PX = 5

type Props = {
  spread: ReaderSpread | undefined
  page_turn: PageTurnTransition | null
  images: ViewerImage[]
  direction: ReaderDirection
  page_background: PageBackgroundTheme
  ink_color: InkColorTheme
  is_mono_page: (item_id: ViewerImage['id']) => boolean
  on_page_load: (item_id: ViewerImage['id'], image: HTMLImageElement) => void
  on_page_turn_end: () => void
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
  page_turn,
  images,
  direction,
  page_background,
  ink_color,
  is_mono_page,
  on_page_load,
  on_page_turn_end,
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
      const swipe_delta = getSwipePageDelta(direction, dx, dy)
      if (swipe_delta !== 0) {
        on_turn_page(swipe_delta)
      }
      return
    }

    if (start.pointer_type !== 'mouse' || start.button !== 0) {
      return
    }
    if (movement > PAGE_TURN_CLICK_MOVE_TOLERANCE_PX) {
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

  function pageElement(
    page: SpreadPage,
    style: CSSProperties,
    className: string,
  ) {
    const image = images[page.index]
    if (
      image === undefined ||
      image.failure !== null ||
      page.width <= 0 ||
      page.height <= 0
    ) {
      return (
        <div
          className={`manga-page-turn-page manga-page-turn-failure ${className}`}
          style={style}
        >
          <div className="manga-page-failure">
            {image?.failure ?? '图片无法显示'}
          </div>
        </div>
      )
    }

    return (
      <div className={`manga-page-turn-page ${className}`} style={style}>
        <img
          className="manga-page"
          data-item-id={image.id}
          src={image.src}
          draggable={false}
          onLoad={event => {
            on_page_load(image.id, event.currentTarget)
          }}
          style={{
            width: '100%',
            height: '100%',
            maxWidth: 'none',
            maxHeight: 'none',
            ...getPageImageFilterStyle(
              page_background,
              ink_color,
              is_mono_page(image.id),
            ),
          }}
        />
      </div>
    )
  }

  function slotStyle(rect: PageSlotRect): CSSProperties {
    return {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    }
  }

  function renderSpread(target: ReaderSpread | undefined) {
    if (target === undefined) {
      return null
    }
    return (
      <div className="manga-page-spread">
        {orderSpreadPagesForDirection(target, direction).map(page => {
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

  function renderTransition(plan: PageTurnPlan) {
    if (plan.kind === 'none') {
      return renderSpread(spread)
    }

    const animation_style = {
      '--manga-page-turn-origin': `${plan.animation.origin} center`,
      '--manga-page-turn-angle': `${plan.animation.angle}deg`,
      '--manga-page-turn-duration': `${PAGE_TURN_DURATION_MS}ms`,
    } as CSSProperties

    const leaf_style: CSSProperties = {
      ...slotStyle(plan.leaf_rect),
      ...animation_style,
    }

    if (plan.kind === 'spread-sheet') {
      return (
        <div
          className="manga-page-turn-leaf is-spread-sheet is-origin-center"
          style={leaf_style}
          onAnimationEnd={event => {
            if (
              event.target === event.currentTarget &&
              event.animationName === 'manga-page-turn'
            ) {
              on_page_turn_end()
            }
          }}
        >
          <div className="manga-page-turn-face manga-page-turn-front">
            {renderSpread(plan.front_spread)}
          </div>
          <div className="manga-page-turn-face manga-page-turn-back">
            {renderSpread(plan.back_spread)}
          </div>
        </div>
      )
    }

    const leaf_front_style: CSSProperties = {
      width: `${plan.front_page.width}px`,
      height: `${plan.front_page.height}px`,
      left: `${(plan.leaf_rect.width - plan.front_page.width) / 2}px`,
      top: `${(plan.leaf_rect.height - plan.front_page.height) / 2}px`,
    }
    const leaf_back_style: CSSProperties = {
      width: `${plan.back_page.width}px`,
      height: `${plan.back_page.height}px`,
      left: `${(plan.leaf_rect.width - plan.back_page.width) / 2}px`,
      top: `${(plan.leaf_rect.height - plan.back_page.height) / 2}px`,
    }

    const leaf = (
      <div
        className={
          `manga-page-turn-leaf is-${plan.kind} ` +
          `is-origin-${plan.animation.origin}`
        }
        style={leaf_style}
        onAnimationEnd={event => {
          if (
            event.target === event.currentTarget &&
            event.animationName === 'manga-page-turn'
          ) {
            on_page_turn_end()
          }
        }}
      >
        <div className="manga-page-turn-face manga-page-turn-front">
          {pageElement(
            plan.front_page.page,
            leaf_front_style,
            'is-leaf-front',
          )}
        </div>
        <div className="manga-page-turn-face manga-page-turn-back">
          {pageElement(
            plan.back_page.page,
            leaf_back_style,
            'is-leaf-back',
          )}
        </div>
      </div>
    )

    if (plan.kind === 'single-sheet') {
      return leaf
    }

    return (
      <>
        <div className="manga-page-turn-static-page">
          {pageElement(
            plan.static_page.page,
            slotStyle(plan.static_page),
            'is-static-page',
          )}
        </div>
        <div className="manga-page-turn-bottom-page">
          {pageElement(
            plan.bottom_page.page,
            slotStyle(plan.bottom_page),
            'is-bottom-page',
          )}
        </div>
        {leaf}
      </>
    )
  }

  const plan = page_turn !== null && page_turn.effect === 'flip-3d'
    ? planPageTurn(
        page_turn.from,
        page_turn.to,
        direction,
        page_turn.delta,
        window.innerWidth,
        window.innerHeight,
      )
    : { kind: 'none' } as PageTurnPlan

  return (
    <div
      className="manga-page-layer"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {plan.kind === 'none' ? renderSpread(spread) : renderTransition(plan)}
    </div>
  )
}
