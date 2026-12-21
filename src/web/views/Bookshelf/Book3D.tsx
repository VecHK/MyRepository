import { type CSSProperties } from 'react'

import type { Item } from '../../../shared/item'
import { useBookCover } from '../Library/shared/useBookCover'
import type { CoverClickEvent } from '../Library/types'
import {
  BOOK_MAX_DEPTH,
  BOOK_MAX_THICKNESS,
  BOOK_MIN_DEPTH,
  BOOK_NO_SPINE_MIN_THICKNESS,
  BOOK_REFERENCE_HEIGHT,
  BOOK_SPINE_MIN_THICKNESS,
  DEFAULT_BOOK_FACE_RATIO,
  DEFAULT_BOOK_SPINE_RATIO,
} from './book-geometry'
import { getPageDirection } from 'web/utils/page-direction'
import { getBookTexture } from './book-texture'
import {
  FallbackBack,
  FallbackFront,
  MissingTextureFront,
  MissingTextureSpine,
  SyntheticSpine,
} from './book-face-content'
import { useBookFaces } from './useBookFaces'
import './index.scss'

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export default function Book3D({
  item,
  onOpen,
  onSetupTexture,
  is_flying_source = false,
}: {
  item: Item
  onOpen: (item: Item, event: CoverClickEvent) => void
  onSetupTexture?: () => void
  is_flying_source?: boolean
}) {
  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const { faces, loading } = useBookFaces(item, config, direction)
  const { cover_ref, get_click_event } = useBookCover(item, false)
  const face_ratio = faces?.face_ratio ?? DEFAULT_BOOK_FACE_RATIO
  const spine_ratio = faces?.spine_ratio ?? DEFAULT_BOOK_SPINE_RATIO
  const min_thickness = config?.mode === 'no-spine' ? BOOK_NO_SPINE_MIN_THICKNESS : BOOK_SPINE_MIN_THICKNESS
  const thickness = clamp(Math.round(spine_ratio * BOOK_REFERENCE_HEIGHT), min_thickness, BOOK_MAX_THICKNESS)
  const depth = clamp(Math.round(face_ratio * BOOK_REFERENCE_HEIGHT), BOOK_MIN_DEPTH, BOOK_MAX_DEPTH)
  const has_texture = config !== null
  const front = has_texture ? (loading ? null : (faces?.front ?? null)) : null
  const back = faces?.back
  const spine = faces?.spine

  const style = {
    '--book-height': `${BOOK_REFERENCE_HEIGHT}px`,
    '--book-thickness': `${thickness}px`,
    '--book-depth': `${depth}px`,
  } as CSSProperties

  function activate() {
    if (!has_texture) {
      onSetupTexture?.()
      return
    }
    const event = get_click_event()
    if (event !== null) {
      onOpen(item, event)
    }
  }

  return (
    <div
      className={`book-3d-slot is-${direction} ${is_flying_source ? 'is-flying-source' : ''}`}
      style={style}
    >
      <div className="book-pull">
        <div
          ref={cover_ref}
          className={`book-3d ${loading ? 'is-loading' : ''} ${has_texture ? '' : 'is-missing-texture'}`}
          title={item.title}
          role="button"
          tabIndex={0}
          aria-label={item.title}
          onClick={activate}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              activate()
            }
          }}
        >
          <div className="book-face book-spine-face">
            {
              !has_texture
                ? <MissingTextureSpine title={item.title} />
                : spine === null
                  ? <SyntheticSpine title={item.title} />
                  : <div
                      className="book-face-texture"
                      style={{ backgroundImage: `url("${spine}")` }}
                    />
            }
            <div className="book-spine-gloss" />
          </div>

          <div className="book-face book-front-face">
            {
              !has_texture
                ? <MissingTextureFront title={item.title} />
                : loading
                  ? <div className="book-face-loading" />
                  : front === null
                    ? <FallbackFront item={item} />
                    : <div
                      className="book-face-texture"
                      style={{ backgroundImage: `url("${front}")` }}
                    />
            }
            <div className="book-cover-curve book-cover-curve-inner" />
          </div>

          <div className="book-face book-back-face">
            {
              back === null
                ? <FallbackBack />
                : <div
                    className="book-face-texture"
                    style={{ backgroundImage: `url("${back}")` }}
                  />
            }
            <div className="book-cover-curve book-cover-curve-inner" />
          </div>

          <div className="book-pages-top" />
          <div className="book-pages-bottom" />
        </div>
      </div>
    </div>
  )
}
