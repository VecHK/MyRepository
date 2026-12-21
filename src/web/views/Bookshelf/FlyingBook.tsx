import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import type { Item } from '../../../shared/item'
import useDisableScroll from 'web/hooks/useDisableScroll'
import { getPageDirection } from 'web/utils/page-direction'
import type { CoverClickEvent } from '../Library/types'
import {
  FallbackBack,
  FallbackFront,
  MissingTextureFront,
  MissingTextureSpine,
  SyntheticSpine,
} from './book-face-content'
import {
  getBookFaces,
  getBookTexture,
  isBookTextureV2,
  type BookTextureConfig,
} from './book-texture'
import { getFlyingBookGeometry } from './flying-geometry'
import {
  BOOK_MAX_THICKNESS,
  BOOK_NO_SPINE_MIN_THICKNESS,
  BOOK_REFERENCE_HEIGHT,
  BOOK_SPINE_FONT_SIZE_AT_REFERENCE,
  BOOK_SPINE_MIN_THICKNESS,
  DEFAULT_BOOK_FACE_RATIO,
  DEFAULT_BOOK_SPINE_RATIO,
} from './book-geometry'
import { useBookFaces } from './useBookFaces'
import './FlyingBook.scss'

function configFaceRatio(
  config: BookTextureConfig | null,
  direction: 'rtl' | 'ltr',
): number {
  if (config === null) {
    return DEFAULT_BOOK_FACE_RATIO
  }
  if (isBookTextureV2(config)) {
    const front = getBookFaces(config, direction).front
    return front === null ? DEFAULT_BOOK_FACE_RATIO : front.width / front.height
  }
  if (config.mode === 'no-spine') {
    return config.image_width / config.image_height
  }
  return (config.face_width * config.image_width) / config.image_height
}

type FlyingBookSceneProps = {
  item: Item
  geometry: ReturnType<typeof getFlyingBookGeometry>
  settled: boolean
  spine_font_size: number
  thumb_blob_url: string
  on_activate?: (event: CoverClickEvent) => void
}

function FlyingBookScene({
  item,
  geometry,
  settled,
  spine_font_size,
  thumb_blob_url,
  on_activate,
}: FlyingBookSceneProps) {
  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const { faces, loading } = useBookFaces(item, config, direction)
  const front_ref = useRef<HTMLDivElement>(null)
  const has_texture = config !== null
  const front = has_texture ? (loading ? null : (faces?.front ?? null)) : null
  const spine = faces?.spine
  const back = faces?.back
  const style = {
    left: `${geometry.targetLeft}px`,
    top: `${geometry.targetTop}px`,
    '--fly-thickness': `${geometry.targetThickness}px`,
    '--fly-depth': `${geometry.targetDepth}px`,
    '--fly-height': `${geometry.targetHeight}px`,
    '--fly-angle': `${geometry.angle}deg`,
    '--book-spine-font-size': `${spine_font_size}px`,
    transform: settled
      ? 'translate(0, 0) scale(1)'
      : `translate(${geometry.startX}px, ${geometry.startY}px) scale(${geometry.scale})`,
  } as CSSProperties

  function activate() {
    if (on_activate === undefined) {
      return
    }
    const front_element = front_ref.current
    if (front_element === null) {
      return
    }
    const rect = front_element.getBoundingClientRect()
    on_activate({
      from: {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      },
      thumbBlobUrl: thumb_blob_url,
    })
  }

  return (
    <div className="flying-book-stage">
      <div
        className="flying-book-pos"
        style={style}
        onClick={on_activate === undefined ? undefined : event => {
          event.stopPropagation()
          activate()
        }}
      >
        <div className="flying-book-float">
          <div className="flying-book-spin">
            <div className="flying-book-rotor">
              <div className="flying-face flying-spine-face">
                {
                  !has_texture
                    ? <MissingTextureSpine title={item.title} />
                    : spine === null || spine === undefined
                      ? <SyntheticSpine title={item.title} />
                      : <div
                          className="flying-face-texture"
                          style={{ backgroundImage: `url("${spine}")` }}
                        />
                }
              </div>

              <div
                ref={front_ref}
                className="flying-face flying-front-face"
              >
                {
                  !has_texture
                    ? <MissingTextureFront title={item.title} />
                    : loading
                      ? <div className="flying-face-loading" />
                      : front === null
                        ? <FallbackFront item={item} />
                        : <div
                          className="flying-face-texture"
                          style={{ backgroundImage: `url("${front}")` }}
                        />
                }
              </div>

              <div className="flying-face flying-back-face">
                {
                  back === null || back === undefined
                    ? <FallbackBack />
                    : <div
                        className="flying-face-texture"
                        style={{ backgroundImage: `url("${back}")` }}
                      />
                }
              </div>

              <div className="flying-pages flying-pages-top" />
              <div className="flying-pages flying-pages-bottom" />
              <div className="flying-pages flying-pages-fore-edge" />
            </div>
          </div>
        </div>
      </div>
      <div
        className="flying-book-floor-shadow"
        style={{
          left: `${geometry.targetLeft + geometry.targetThickness / 2}px`,
          top: `${geometry.targetTop + geometry.targetHeight - FLOOR_SHADOW_OFFSET_PX}px`,
          width: `${geometry.targetDepth * FLOOR_SHADOW_WIDTH_RATIO}px`,
        }}
      />
    </div>
  )
}

export default function FlyingBook({
  item,
  event,
  onClose,
  onOpen,
}: {
  item: Item
  event: CoverClickEvent
  onClose: () => void
  onOpen: (item: Item, event: CoverClickEvent) => void
}) {
  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const [settled, setSettled] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [closing, setClosing] = useState(false)
  const geometry = getFlyingBookGeometry({
    from: event.from,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    faceRatio: configFaceRatio(config, direction),
    direction,
  })
  const spine_font_size = event.from.height > 0
    ? BOOK_SPINE_FONT_SIZE_AT_REFERENCE * geometry.targetHeight / event.from.height
    : BOOK_SPINE_FONT_SIZE_AT_REFERENCE

  useDisableScroll(true)

  useEffect(() => {
    let inner_raf = 0
    const outer_raf = window.requestAnimationFrame(() => {
      inner_raf = window.requestAnimationFrame(() => {
        setSettled(true)
        setSpinning(true)
      })
    })
    return () => {
      window.cancelAnimationFrame(outer_raf)
      window.cancelAnimationFrame(inner_raf)
    }
  }, [])

  useEffect(() => {
    function on_keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        close()
      }
    }
    window.addEventListener('keydown', on_keydown)
    return () => {
      window.removeEventListener('keydown', on_keydown)
    }
  })

  function close() {
    if (closing) {
      return
    }
    setClosing(true)
    setSettled(false)
    setSpinning(false)
    window.setTimeout(() => {
      onClose()
    }, FLYING_BOOK_CLOSE_DURATION_MS)
  }

  return (
    <div
      className={`flying-book-overlay is-${direction} ${settled ? 'is-settled' : ''} ${spinning ? 'is-spinning' : ''} ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      onClick={close}
    >
      <div className="flying-book-mask" />
      <FlyingBookScene
        item={item}
        geometry={geometry}
        settled={settled}
        spine_font_size={spine_font_size}
        thumb_blob_url={event.thumbBlobUrl}
        on_activate={next_event => {
          if (!closing) {
            onOpen(item, next_event)
          }
        }}
      />
    </div>
  )
}

function previewThickness(
  item: Item,
  config: BookTextureConfig | null,
  direction: 'rtl' | 'ltr',
  target_height: number,
): number {
  const spine = isBookTextureV2(config)
    ? getBookFaces(config, direction).spine
    : null
  const spine_ratio = spine === null ? DEFAULT_BOOK_SPINE_RATIO : spine.width / spine.height
  const min_thickness = config?.mode === 'no-spine' ? BOOK_NO_SPINE_MIN_THICKNESS : BOOK_SPINE_MIN_THICKNESS
  const thickness_at_480 = Math.min(
    BOOK_MAX_THICKNESS,
    Math.max(min_thickness, Math.round(spine_ratio * BOOK_REFERENCE_HEIGHT)),
  )
  return Math.max(1, thickness_at_480 * target_height / BOOK_REFERENCE_HEIGHT)
}

const COVERFLOW_BOOK_ANGLE = 45
const FLYING_BOOK_CLOSE_DURATION_MS = 560
const COVERFLOW_PREVIEW_MIN_HEIGHT_PX = 220
const COVERFLOW_PREVIEW_MAX_HEIGHT_PX = 620
const COVERFLOW_PREVIEW_HEIGHT_RATIO = 0.8
const COVERFLOW_PREVIEW_FALLBACK_THICKNESS_PX = 24
const SIZE_MEASURE_EPSILON_PX = 0.5
const FLOOR_SHADOW_OFFSET_PX = 4
const FLOOR_SHADOW_WIDTH_RATIO = 0.78

export function FlyingBookPreview({ item }: { item: Item }) {
  const root_ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)

  useLayoutEffect(() => {
    const root = root_ref.current
    if (root === null) {
      return
    }
    const measure = () => {
      const rect = root.getBoundingClientRect()
      setSize(current => (
        current !== null
        && Math.abs(current.width - rect.width) < SIZE_MEASURE_EPSILON_PX
        && Math.abs(current.height - rect.height) < SIZE_MEASURE_EPSILON_PX
          ? current
          : { width: rect.width, height: rect.height }
      ))
    }
    measure()
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(root)
    }
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const face_ratio = configFaceRatio(config, direction)
  const angle = COVERFLOW_BOOK_ANGLE
  const target_height = size === null
    ? 0
    : Math.max(
      COVERFLOW_PREVIEW_MIN_HEIGHT_PX,
      Math.min(
        COVERFLOW_PREVIEW_MAX_HEIGHT_PX,
        size.height * COVERFLOW_PREVIEW_HEIGHT_RATIO,
      ),
    )
  const target_thickness = size === null
    ? COVERFLOW_PREVIEW_FALLBACK_THICKNESS_PX
    : previewThickness(item, config, direction, target_height)
  const geometry = size === null
    ? null
    : getFlyingBookGeometry({
        from: {
          top: 0,
          left: 0,
          width: target_thickness,
          height: target_height,
        },
        viewportWidth: size.width,
        viewportHeight: size.height,
        faceRatio: face_ratio,
        direction,
        targetHeight: target_height,
        angle,
      })
  return (
    <div ref={root_ref} className="coverflow-flying-book">
      {geometry !== null && (
        <div
          className={`flying-book-overlay coverflow-flying-book-overlay is-${direction} is-settled is-spinning`}
        >
          <FlyingBookScene
            item={item}
            geometry={geometry}
            settled
            spine_font_size={BOOK_SPINE_FONT_SIZE_AT_REFERENCE * target_height / BOOK_REFERENCE_HEIGHT}
            thumb_blob_url=""
          />
        </div>
      )}
    </div>
  )
}
