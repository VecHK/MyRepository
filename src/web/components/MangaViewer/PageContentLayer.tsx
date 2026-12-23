import { useEffect, useLayoutEffect, useRef } from 'react'
import type { CSSProperties, HTMLAttributes, RefObject } from 'react'
import { PageCurlRenderer, type CurlPage } from './PageCurlRenderer'
import { curlPoint } from './page-curl'
import { layoutSpread, type PageSlotRect } from './page-turn-layout'
import type { PageTurnTransition } from './page-turn'
import {
  getPageImageFilterStyle, type InkColorTheme, type PageBackgroundTheme,
} from './reader-color'
import {
  orderSpreadPagesForDirection, type ReaderDirection, type ReaderSpread,
  type ReaderViewport, type SpreadPage,
} from './reader-layout'
import type { ViewerImage } from './types'

type Props = {
  spread: ReaderSpread | undefined
  page_turn: PageTurnTransition | null
  images: ViewerImage[]
  direction: ReaderDirection
  viewport: ReaderViewport
  animated: boolean
  preloads: RefObject<Map<string, HTMLImageElement>>
  controls: HTMLAttributes<HTMLDivElement>
  page_background: PageBackgroundTheme
  ink_color: InkColorTheme
  is_mono_page: (item_id: ViewerImage['id']) => boolean
  on_page_load: (item_id: ViewerImage['id'], image: HTMLImageElement) => void
}

function slotStyle({ left, top, width, height }: PageSlotRect): CSSProperties {
  return { left, top, width, height }
}

export default function PageContentLayer({
  spread, page_turn, images, direction, viewport, animated, preloads, controls,
  page_background, ink_color, is_mono_page, on_page_load,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<PageCurlRenderer | null>(null)
  const leafRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const plan = page_turn?.plan

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: false })
    if (!gl) return
    try {
      rendererRef.current = new PageCurlRenderer(gl)
    } catch {
      return
    }
    function dispose() {
      rendererRef.current?.dispose()
      rendererRef.current = null
    }
    canvas.addEventListener('webglcontextlost', dispose)
    return () => {
      canvas.removeEventListener('webglcontextlost', dispose)
      dispose()
    }
  }, [animated])

  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer || !spread) return
    // The parent refreshes its preload map in a passive effect after a page change.
    const jobs = new Set<number>()
    const pending = new Set<HTMLImageElement>()
    function warm(image: HTMLImageElement) {
      if (!image.naturalWidth) return
      try {
        renderer?.upload(image)
      } catch {
        // A texture that cannot be uploaded can still be displayed by the CSS leaf.
      }
    }
    function loaded(event: Event) {
      const image = event.target as HTMLImageElement
      jobs.add(requestAnimationFrame(() => warm(image)))
    }
    jobs.add(requestAnimationFrame(() => {
      const nearby = images.slice(Math.max(0, spread.start - 2), spread.end + 3)
      for (const page of nearby) {
        const image = preloads.current?.get(page.src)
        if (image) pending.add(image)
      }
      renderer.retain(pending)
      for (const image of pending) {
        if (image.complete) warm(image)
        else image.addEventListener('load', loaded, { once: true })
      }
    }))
    return () => {
      for (const job of jobs) cancelAnimationFrame(job)
      for (const image of pending) image.removeEventListener('load', loaded)
    }
  }, [animated, images, preloads, spread])

  useLayoutEffect(() => {
    const stage = stageRef.current
    const leaf = leafRef.current
    const canvas = canvasRef.current
    if (!page_turn || !plan || !stage || !leaf || !canvas) return
    const renderer = rendererRef.current
    let drawMesh: ((progress: number) => void) | undefined
    if (renderer) {
      const pages: CurlPage[] = []
      for (const back of [false, true]) {
        const slots = plan.kind === 'spread-sheet'
          ? layoutSpread(back ? plan.back_spread : plan.front_spread, direction, viewport.width, viewport.height)
          : [back ? plan.back_page : plan.front_page]
        for (const slot of slots) {
          const page = images[slot.page.index]
          const image = preloads.current?.get(page.src)
          if (image?.naturalWidth) pages.push({ slot, image, mono: is_mono_page(page.id), back })
        }
      }
      const expected = plan.kind === 'spread-sheet'
        ? plan.front_spread.pages.length + plan.back_spread.pages.length : 2
      if (pages.length === expected) {
        try {
          drawMesh = renderer.prepare(plan, viewport, pages, page_background, ink_color)
        } catch {
          drawMesh = undefined
        }
      }
    }
    const fallback = () => {
      drawMesh = undefined
      canvas.hidden = true
      leaf.hidden = false
      page_turn.draw?.(page_turn.progress)
    }
    canvas.hidden = !drawMesh
    leaf.hidden = !!drawMesh
    canvas.addEventListener('webglcontextlost', fallback)
    page_turn.draw = progress => {
      const lift = Math.sin(Math.PI * progress)
      stage.style.setProperty('--lift', String(lift))
      if (plan.kind === 'two-page') {
        const edge = drawMesh ? curlPoint(1, progress, false).x : Math.cos(Math.PI * progress)
        stage.style.setProperty('--shadow-edge', `${100 * edge}%`)
        stage.style.setProperty('--shadow-width', `${12 + 38 * lift}%`)
        stage.style.setProperty('--shadow-bias', String(progress))
      }
      if (drawMesh) {
        try {
          drawMesh(progress)
        } catch {
          fallback()
        }
      } else {
        leaf.style.transform = `rotateY(${plan.animation.angle * progress}deg)`
      }
    }
    page_turn.draw(page_turn.progress)
    return () => {
      page_turn.draw = undefined
      canvas.hidden = true
      canvas.removeEventListener('webglcontextlost', fallback)
    }
  }, [page_turn, plan, viewport, direction, images, is_mono_page, preloads, page_background, ink_color])

  function renderPage(page: SpreadPage) {
    const image = images[page.index]
    if (!image || image.failure || page.width <= 0 || page.height <= 0) {
      return <div key={page.index} className="manga-page-failure">{image?.failure ?? '图片无法显示'}</div>
    }
    const cached = preloads.current?.get(image.src)
    const pending = !cached?.complete || !cached.naturalWidth
    const picture = (
      <img
        key={page.index}
        className="manga-page"
        data-item-id={image.id}
        src={image.src}
        draggable={false}
        onLoad={event => {
          event.currentTarget.removeAttribute('data-loading')
          on_page_load(image.id, event.currentTarget)
        }}
        data-loading={pending || undefined}
        onError={event => event.currentTarget.setAttribute('data-loading', 'error')}
        style={{
          width: page.width,
          height: page.height,
          ...getPageImageFilterStyle(page_background, ink_color, is_mono_page(image.id)),
        }}
      />
    )
    if (!pending) return picture
    return (
      <div key={page.index} className="manga-page-pending" style={{ width: page.width, height: page.height }}>
        {picture}
        <span>第 {page.index + 1} 页加载中…</span>
        <span>第 {page.index + 1} 页加载失败</span>
      </div>
    )
  }

  function renderSpread(target: ReaderSpread) {
    return (
      <div className="manga-page-spread">
        {orderSpreadPagesForDirection(target, direction).map(renderPage)}
      </div>
    )
  }

  return (
    <div className="manga-page-layer" {...controls}>
      {plan ? (
        <div className="manga-turn-stage" key="turn" ref={stageRef}>
          {plan.kind === 'two-page' && (
            <>
              <div className={`manga-turn-base is-static from-${plan.side}`} style={slotStyle(plan.static_page)}>
                {renderPage(plan.static_page.page)}
              </div>
              <div className={`manga-turn-base is-bottom from-${plan.side}`} style={slotStyle(plan.bottom_page)}>
                {renderPage(plan.bottom_page.page)}
              </div>
            </>
          )}
          <div
            className="manga-turn-leaf"
            ref={leafRef}
            style={{ ...slotStyle(plan.leaf_rect), transformOrigin: `${plan.animation.origin} center` }}
          >
            <div className="manga-turn-face">
              {plan.kind === 'spread-sheet' ? renderSpread(plan.front_spread) : renderPage(plan.front_page.page)}
            </div>
            <div className="manga-turn-face is-back">
              {plan.kind === 'spread-sheet' ? renderSpread(plan.back_spread) : renderPage(plan.back_page.page)}
            </div>
          </div>
        </div>
      ) : spread && renderSpread(spread)}
      {animated && <canvas className="manga-turn-canvas" ref={canvasRef} aria-hidden="true" hidden />}
    </div>
  )
}
