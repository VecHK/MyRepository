import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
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
import {
  captureFlyingBookCloseOrigin,
  getFlyingBookClosingPose,
  getFlyingBookGeometry,
  getFlyingBookPose,
  type FlyingBookCloseOrigin,
} from './flying-geometry'
import {
  bookThickness,
  BOOK_REFERENCE_HEIGHT,
  BOOK_SPINE_FONT_SIZE_AT_REFERENCE,
  DEFAULT_BOOK_FACE_RATIO,
  DEFAULT_BOOK_SPINE_RATIO,
} from './book-geometry'
import { useBookFaces } from './useBookFaces'
import './FlyingBook.scss'

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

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
  book_pos_ref?: RefObject<HTMLDivElement>
  front_face_ref?: RefObject<HTMLDivElement>
  show_floor_shadow?: boolean
  has_left_neighbor?: boolean
  has_right_neighbor?: boolean
  source_rect?: CoverClickEvent['from']
}

function FlyingBookScene({
  item,
  geometry,
  spine_font_size,
  book_pos_ref,
  front_face_ref,
  show_floor_shadow = false,
  has_left_neighbor = false,
  has_right_neighbor = false,
  source_rect,
}: FlyingBookSceneProps) {
  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const { faces, loading } = useBookFaces(item, config, direction)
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
    '--fly-inv-shelf-scale': String(1 / geometry.scale),
    '--book-spine-font-size': `${spine_font_size}px`,
  } as CSSProperties

  return (
    <div className="flying-book-stage">
      {has_right_neighbor && source_rect !== undefined && (
        <div
          className="flying-slot-seam"
          aria-hidden
          style={{
            left: `${source_rect.left + source_rect.width}px`,
            top: `${source_rect.top + BOOK_TOP_RADIUS_PX}px`,
            height: `${Math.max(0, source_rect.height - BOOK_TOP_RADIUS_PX)}px`,
          }}
        />
      )}
      <div
        ref={book_pos_ref}
        className="flying-book-pos"
        style={style}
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
          <div className="flying-spine-gloss" aria-hidden />
          {has_left_neighbor && <div className="flying-spine-shelf-ao" aria-hidden />}
          <div className="flying-spine-shelf-after" aria-hidden />
        </div>

        <div ref={front_face_ref} className="flying-face flying-front-face">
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
      {show_floor_shadow && (
        <div
          className="flying-book-floor-shadow"
          style={{
            left: `${geometry.targetLeft + geometry.targetThickness / 2}px`,
            top: `${geometry.targetTop + geometry.targetHeight - FLOOR_SHADOW_OFFSET_PX}px`,
            width: `${geometry.targetDepth * FLOOR_SHADOW_WIDTH_RATIO}px`,
          }}
        />
      )}
    </div>
  )
}

type DragGesture = {
  pointerId: number
  startX: number
  startY: number
  lastX: number
  lastY: number
  lastTime: number
  moved: boolean
  onBook: boolean
}

export default function FlyingBook({
  item,
  event,
  onClose,
  onOpen,
  onEditCover,
}: {
  item: Item
  event: CoverClickEvent
  onClose: () => void
  onOpen: (item: Item, event: CoverClickEvent) => void
  onEditCover?: (item: Item) => void
}) {
  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const overlayRef = useRef<HTMLDivElement>(null)
  const bookPosRef = useRef<HTMLDivElement>(null)
  const frontFaceRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragGesture | null>(null)
  const motion = useRef({
    progress: 0,
    idleMs: 0,
    hoverYaw: 0,
    hoverPitch: 0,
    targetHoverYaw: 0,
    targetHoverPitch: 0,
    dragYaw: 0,
    dragPitch: 0,
    velYaw: 0,
    velPitch: 0,
    closeOrigin: null as FlyingBookCloseOrigin | null,
    closeElapsedMs: 0,
  })
  const [closing, setClosing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [has_left_neighbor, setHasLeftNeighbor] = useState(false)
  const [has_right_neighbor, setHasRightNeighbor] = useState(false)
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }))
  const [source, setSource] = useState(event.from)
  const geometry = getFlyingBookGeometry({
    from: source,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    faceRatio: configFaceRatio(config, direction),
    direction,
  })
  const spine_font_size = BOOK_SPINE_FONT_SIZE_AT_REFERENCE * geometry.targetHeight / BOOK_REFERENCE_HEIGHT
  const actions_top = Math.min(
    viewport.height - ACTION_BAR_BOTTOM_MARGIN_PX,
    Math.round(geometry.targetTop + geometry.targetHeight * 1.085 + ACTION_BAR_BOOK_GAP_PX),
  )

  useDisableScroll(true)

  function openReader() {
    if (closing) return
    const front_rect = frontFaceRef.current?.getBoundingClientRect()
    const pos_rect = bookPosRef.current?.getBoundingClientRect()
    const rect = front_rect && front_rect.width > 8
      ? front_rect
      : pos_rect
    onOpen(item, {
      from: rect
        ? {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }
        : event.from,
      thumbBlobUrl: event.thumbBlobUrl,
    })
  }

  function editCover() {
    if (closing) return
    if (onEditCover !== undefined) {
      onEditCover(item)
    } else {
      onClose()
    }
  }

  function close() {
    if (closing) return
    const state = motion.current
    const currentPose = getFlyingBookPose(geometry, state.progress, state.idleMs, {
      yawOffset: state.dragYaw + state.hoverYaw,
      pitchOffset: state.dragPitch + state.hoverPitch,
    })
    state.closeOrigin = captureFlyingBookCloseOrigin(currentPose)
    state.closeElapsedMs = 0
    state.velYaw = 0
    state.velPitch = 0
    state.targetHoverYaw = 0
    state.targetHoverPitch = 0
    setDragging(false)
    dragRef.current = null
    setClosing(true)
  }

  useLayoutEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    const style = overlay.style
    const state = motion.current
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (closing && reduced) {
      onClose()
      return
    }

    let frame = 0
    let lastTime = performance.now()

    function animate(now: number) {
      const elapsed = Math.min(64, Math.max(0, now - lastTime))
      lastTime = now

      let pose
      if (closing) {
        state.closeElapsedMs += elapsed
        const origin = state.closeOrigin ?? captureFlyingBookCloseOrigin(
          getFlyingBookPose(geometry, state.progress, state.idleMs),
        )
        state.closeOrigin = origin
        pose = getFlyingBookClosingPose(geometry, state.closeElapsedMs, origin)
      } else {
        if (reduced) {
          state.progress = 1
        } else if (state.progress < 1) {
          state.progress = Math.min(1, state.progress + elapsed / FLYING_BOOK_OPEN_DURATION_MS)
        } else if (dragRef.current === null) {
          state.idleMs += elapsed
        }

        const hoverBlend = 1 - Math.exp(-elapsed / HOVER_DAMPING_MS)
        state.hoverYaw += (state.targetHoverYaw - state.hoverYaw) * hoverBlend
        state.hoverPitch += (state.targetHoverPitch - state.hoverPitch) * hoverBlend

        if (dragRef.current === null) {
          const decay = Math.exp(-elapsed / INERTIA_DECAY_MS)
          state.dragYaw += state.velYaw * elapsed
          state.dragPitch = clamp(state.dragPitch + state.velPitch * elapsed, -MAX_DRAG_PITCH_DEG, MAX_DRAG_PITCH_DEG)
          state.velYaw *= decay
          state.velPitch *= decay
          if (Math.abs(state.velYaw) < 0.001) state.velYaw = 0
          if (Math.abs(state.velPitch) < 0.001) state.velPitch = 0
        }

        pose = getFlyingBookPose(geometry, state.progress, state.idleMs, {
          yawOffset: state.dragYaw + state.hoverYaw,
          pitchOffset: state.dragPitch + state.hoverPitch,
        })
      }

      style.setProperty('--fly-transform', [
        `translate3d(${pose.x}px, ${pose.y}px, 0)`,
        `perspective(${pose.perspective}px) translateZ(${pose.z}px)`,
        `rotateZ(${pose.roll}deg) rotateX(${pose.pitch}deg) rotateY(${pose.yaw}deg)`,
        `scale3d(${pose.scale}, ${pose.scale}, ${pose.scale})`,
      ].join(' '))
      style.setProperty('--fly-mask', String(pose.maskOpacity))
      style.setProperty('--fly-actions-opacity', String(pose.actionsOpacity))
      style.setProperty('--fly-actions-y', `${(1 - pose.actionsOpacity) * 10}px`)
      style.setProperty('--fly-protrude', String(pose.protrude))
      style.setProperty('--fly-shelf-blend', String(pose.shelfBlend))
      style.setProperty('--fly-spine-shade', String(pose.spineShade))
      style.setProperty('--fly-front-shade', String(pose.frontShade))
      style.setProperty('--fly-back-shade', String(pose.backShade))
      style.setProperty('--fly-sheen-x', `${pose.sheenX}%`)
      style.setProperty('--fly-sheen-y', `${pose.sheenY}%`)

      if (closing && pose.done) {
        onClose()
      } else if (closing || !reduced || dragRef.current !== null) {
        frame = requestAnimationFrame(animate)
      }
    }
    animate(lastTime)
    return () => cancelAnimationFrame(frame)
  }, [geometry, closing, onClose])

  useLayoutEffect(() => {
    const slot = document.querySelector('.book-3d-slot.is-flying-source')
    setHasLeftNeighbor(Boolean(slot?.previousElementSibling))
    setHasRightNeighbor(Boolean(slot?.nextElementSibling))
    if (slot) {
      const rect = slot.getBoundingClientRect()
      setSource(current => (
        Math.abs(current.left - rect.left) < SIZE_MEASURE_EPSILON_PX
        && Math.abs(current.top - rect.top) < SIZE_MEASURE_EPSILON_PX
        && Math.abs(current.width - rect.width) < SIZE_MEASURE_EPSILON_PX
        && Math.abs(current.height - rect.height) < SIZE_MEASURE_EPSILON_PX
          ? current
          : rect
      ))
    }
  }, [item.id])

  useEffect(() => {
    function resize() {
      const slot = document.querySelector('.book-3d-slot.is-flying-source')
      setHasLeftNeighbor(Boolean(slot?.previousElementSibling))
      setHasRightNeighbor(Boolean(slot?.nextElementSibling))
      setViewport({ width: window.innerWidth, height: window.innerHeight })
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

  function handlePointerDown(pointerEvent: ReactPointerEvent<HTMLDivElement>) {
    if (closing || pointerEvent.button !== 0 || !pointerEvent.isPrimary) return
    const target = pointerEvent.target as Node | null
    const onBook = !!(target && bookPosRef.current?.contains(target))
    motion.current.velYaw = 0
    motion.current.velPitch = 0
    dragRef.current = {
      pointerId: pointerEvent.pointerId,
      startX: pointerEvent.clientX,
      startY: pointerEvent.clientY,
      lastX: pointerEvent.clientX,
      lastY: pointerEvent.clientY,
      lastTime: performance.now(),
      moved: false,
      onBook,
    }
    if (pointerEvent.isTrusted) {
      pointerEvent.currentTarget.setPointerCapture(pointerEvent.pointerId)
    }
  }

  function handlePointerMove(pointerEvent: ReactPointerEvent<HTMLDivElement>) {
    if (closing) return
    const state = motion.current
    const gesture = dragRef.current
    if (gesture && gesture.pointerId === pointerEvent.pointerId) {
      const now = performance.now()
      const dt = Math.max(8, now - gesture.lastTime)
      const dx = pointerEvent.clientX - gesture.lastX
      const dy = pointerEvent.clientY - gesture.lastY
      if (!gesture.moved && Math.hypot(pointerEvent.clientX - gesture.startX, pointerEvent.clientY - gesture.startY) > DRAG_THRESHOLD_PX) {
        gesture.moved = true
        setDragging(true)
      }
      if (gesture.moved) {
        const deltaYaw = dx * DRAG_YAW_PER_PX
        const deltaPitch = -dy * DRAG_PITCH_PER_PX
        state.dragYaw += deltaYaw
        state.dragPitch = clamp(state.dragPitch + deltaPitch, -MAX_DRAG_PITCH_DEG, MAX_DRAG_PITCH_DEG)
        state.velYaw = clamp(deltaYaw / dt, -MAX_SPIN_VELOCITY, MAX_SPIN_VELOCITY)
        state.velPitch = clamp(deltaPitch / dt, -MAX_SPIN_VELOCITY * 0.5, MAX_SPIN_VELOCITY * 0.5)
      }
      gesture.lastX = pointerEvent.clientX
      gesture.lastY = pointerEvent.clientY
      gesture.lastTime = now
      return
    }

    const nx = (pointerEvent.clientX / Math.max(1, viewport.width)) * 2 - 1
    const ny = (pointerEvent.clientY / Math.max(1, viewport.height)) * 2 - 1
    state.targetHoverYaw = nx * HOVER_MAX_YAW_DEG
    state.targetHoverPitch = -ny * HOVER_MAX_PITCH_DEG
  }

  function finishPointer(pointerEvent: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const gesture = dragRef.current
    if (!gesture || gesture.pointerId !== pointerEvent.pointerId) return
    dragRef.current = null
    setDragging(false)
    if (cancelled || gesture.moved) {
      if (performance.now() - gesture.lastTime > 60) {
        motion.current.velYaw = 0
        motion.current.velPitch = 0
      }
      return
    }
    // Clicking the 3D book itself does nothing; clicking backdrop closes.
    if (!gesture.onBook) {
      close()
    }
  }

  return (
    <div
      ref={overlayRef}
      className={[
        'flying-book-overlay',
        `is-${direction}`,
        closing ? 'is-closing' : '',
        dragging ? 'is-dragging' : '',
      ].filter(Boolean).join(' ')}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={pointerEvent => finishPointer(pointerEvent, false)}
      onPointerCancel={pointerEvent => finishPointer(pointerEvent, true)}
      onPointerLeave={() => {
        if (!dragRef.current) {
          motion.current.targetHoverYaw = 0
          motion.current.targetHoverPitch = 0
        }
      }}
    >
      <div className="flying-book-mask" />
      <FlyingBookScene
        item={item}
        geometry={geometry}
        spine_font_size={spine_font_size}
        book_pos_ref={bookPosRef}
        front_face_ref={frontFaceRef}
        has_left_neighbor={has_left_neighbor}
        has_right_neighbor={has_right_neighbor}
        source_rect={source}
      />
      <div
        className="flying-book-actions"
        role="toolbar"
        aria-label="图书操作"
        style={{ top: `${actions_top}px` }}
        onPointerDown={pointerEvent => pointerEvent.stopPropagation()}
      >
        <button
          type="button"
          className="listing-option listing-option-filter flying-book-action-btn"
          onClick={openReader}
        >
          打开
        </button>
        {onEditCover !== undefined && (
          <button
            type="button"
            className="listing-option listing-option-filter flying-book-action-btn"
            onClick={editCover}
          >
            编辑封面
          </button>
        )}
      </div>
    </div>
  )
}

function previewThickness(
  _item: Item,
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
const FLYING_BOOK_OPEN_DURATION_MS = 640
const HOVER_DAMPING_MS = 110
const INERTIA_DECAY_MS = 180
const HOVER_MAX_YAW_DEG = 6.5
const HOVER_MAX_PITCH_DEG = 4
const DRAG_THRESHOLD_PX = 6
const DRAG_YAW_PER_PX = 0.44
const DRAG_PITCH_PER_PX = 0.24
const MAX_DRAG_PITCH_DEG = 24
const MAX_SPIN_VELOCITY = 0.36
const ACTION_BAR_BOOK_GAP_PX = 20
const ACTION_BAR_BOTTOM_MARGIN_PX = 58
const COVERFLOW_PREVIEW_MAX_HEIGHT_PX = 620
const COVERFLOW_PREVIEW_HEIGHT_RATIO = 0.78
const COVERFLOW_PREVIEW_FALLBACK_THICKNESS_PX = 24
const SIZE_MEASURE_EPSILON_PX = 0.5
const BOOK_TOP_RADIUS_PX = 2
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
            show_floor_shadow
          />
        </div>
      )}
    </div>
  )
}
