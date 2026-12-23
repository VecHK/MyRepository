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
import { getFlyingBookGeometry, getFlyingBookPose } from './flying-geometry'
import {
  bookThickness,
  BOOK_REFERENCE_HEIGHT,
  BOOK_SPINE_FONT_SIZE_AT_REFERENCE,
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
  spine_font_size: number
  thumb_blob_url: string
  on_activate?: (event: CoverClickEvent) => void
}

function FlyingBookScene({
  item,
  geometry,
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
        <div className="flying-face flying-spine-face">
          {
            !has_texture
              ? <MissingTextureSpine title={item.title} />
              : spine === null || spine === undefined
                ? <SyntheticSpine item={item} config={config} />
                : <div
                    className="flying-face-texture"
                    style={{ backgroundImage: `url("${spine}")` }}
                  />
          }
        </div>

        <div ref={front_ref} className="flying-face flying-front-face">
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
      <div
        className="flying-book-floor-shadow"
        style={{
          left: `${geometry.targetLeft + geometry.targetThickness / 2}px`,
          top: `${geometry.targetTop + geometry.targetHeight - FLOOR_SHADOW_OFFSET_PX}px`,
          width: `var(--fly-shadow-width, ${geometry.targetDepth * FLOOR_SHADOW_WIDTH_RATIO}px)`,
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
  const overlayRef = useRef<HTMLDivElement>(null)
  const motion = useRef({ progress: 0, idleMs: 0 })
  const [closing, setClosing] = useState(false)
  const [source, setSource] = useState(event.from)
  const geometry = getFlyingBookGeometry({
    from: source,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    faceRatio: configFaceRatio(config, direction),
    direction,
  })
  const spine_font_size = BOOK_SPINE_FONT_SIZE_AT_REFERENCE * geometry.targetHeight / BOOK_REFERENCE_HEIGHT

  useDisableScroll(true)

  useLayoutEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    const style = overlay.style
    const state = motion.current
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let lastTime = performance.now()

    function animate(now: number) {
      const elapsed = Math.max(0, now - lastTime)
      lastTime = now
      if (reduced) {
        state.progress = closing ? 0 : 1
      } else if (closing) {
        state.progress = Math.max(0, state.progress - elapsed / FLYING_BOOK_CLOSE_DURATION_MS)
      } else if (state.progress < 1) {
        state.progress = Math.min(1, state.progress + elapsed / FLYING_BOOK_OPEN_DURATION_MS)
      } else {
        state.idleMs += elapsed
      }

      const pose = getFlyingBookPose(geometry, state.progress, state.idleMs)
      style.setProperty('--fly-transform', [
        `translate3d(${pose.x}px, ${pose.y}px, 0)`,
        `perspective(${pose.perspective}px) translateZ(${pose.z}px)`,
        `rotateX(${pose.pitch}deg) rotateY(${pose.yaw}deg)`,
        `scale3d(${pose.scale}, ${pose.scale}, ${pose.scale})`,
      ].join(' '))
      style.setProperty('--fly-mask', String(pose.maskOpacity))
      style.setProperty('--fly-shadow-x', `${pose.x}px`)
      style.setProperty('--fly-shadow-y', `${pose.shadowY}px`)
      style.setProperty('--fly-shadow-width', `${pose.shadowWidth}px`)
      style.setProperty('--fly-shadow-opacity', String(pose.shadowOpacity))
      style.setProperty('--fly-spine-shade', String(0.34 * (1 - pose.spineLight)))
      style.setProperty('--fly-front-shade', String(0.32 * (1 - pose.frontLight)))
      style.setProperty('--fly-back-shade', String(0.32 * (1 + pose.frontLight)))
      style.setProperty('--fly-sheen', `${50 + 92 * pose.spineLight}%`)

      if (closing && state.progress === 0) {
        onClose()
      } else if (!reduced) {
        frame = requestAnimationFrame(animate)
      }
    }
    animate(lastTime)
    return () => cancelAnimationFrame(frame)
  }, [geometry, closing, onClose])

  useEffect(() => {
    function resize() {
      const slot = document.querySelector('.book-3d-slot.is-flying-source')
      setSource(slot?.getBoundingClientRect() ?? { ...event.from })
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [event.from])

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
  }

  return (
    <div
      ref={overlayRef}
      className={`flying-book-overlay is-${direction} ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      onClick={close}
    >
      <div className="flying-book-mask" />
      <FlyingBookScene
        item={item}
        geometry={geometry}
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
  const thickness_at_480 = bookThickness(config, spine_ratio)
  return Math.max(1, thickness_at_480 * target_height / BOOK_REFERENCE_HEIGHT)
}

// The unrotated solid faces spine-first, so a quarter turn presents the cover.
const COVERFLOW_BOOK_ANGLE = 90
const FLYING_BOOK_OPEN_DURATION_MS = 760
const FLYING_BOOK_CLOSE_DURATION_MS = 560
const COVERFLOW_PREVIEW_MAX_HEIGHT_PX = 620
const COVERFLOW_PREVIEW_HEIGHT_RATIO = 0.78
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
    : Math.min(
      COVERFLOW_PREVIEW_MAX_HEIGHT_PX,
      size.height * COVERFLOW_PREVIEW_HEIGHT_RATIO,
      // Leave room for the corners as the rotation axis tilts.
      size.width / (face_ratio + 0.24),
    )
  const target_thickness = size === null
    ? COVERFLOW_PREVIEW_FALLBACK_THICKNESS_PX
    : previewThickness(item, config, direction, target_height)
  const geometry = size === null || target_height <= 0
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
      {geometry !== null && size !== null && (
        <div
          key={item.id}
          className={`flying-book-overlay coverflow-flying-book-overlay is-${direction}`}
          style={{ '--shadow-gap': `${Math.min(64, (size.height - target_height) * 0.3)}px` } as CSSProperties}
        >
          <FlyingBookScene
            item={item}
            geometry={geometry}
            spine_font_size={BOOK_SPINE_FONT_SIZE_AT_REFERENCE * target_height / BOOK_REFERENCE_HEIGHT}
            thumb_blob_url=""
          />
        </div>
      )}
    </div>
  )
}
