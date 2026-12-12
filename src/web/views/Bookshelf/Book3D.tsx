import { type CSSProperties } from 'react'

import type { Item } from 'server/core/Item'
import { useBookCover } from '../Library/shared/useBookCover'
import type { CoverClickEvent } from '../Library/types'
import { getBookTexture } from './book-texture'
import { useBookFaces } from './useBookFaces'
import './index.scss'

const BOOK_HEIGHT = 480

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function SyntheticSpine({ title }: { title: string }) {
  return (
    <div className="book-synthetic-spine">
      <span>{title}</span>
    </div>
  )
}

function FallbackFront({ item }: { item: Item }) {
  return (
    <div className="book-fallback-front">
      <span>{item.title}</span>
    </div>
  )
}

function FallbackBack() {
  return <div className="book-fallback-back" />
}

export default function Book3D({
  item,
  expanded,
  onExpand,
  onOpen,
}: {
  item: Item
  expanded: boolean
  onExpand: () => void
  onOpen: (item: Item, event: CoverClickEvent) => void
}) {
  const config = getBookTexture(item)
  const { faces, loading } = useBookFaces(item, config)
  const { cover_ref, thumb, get_click_event } = useBookCover(item)

  const face_ratio = faces?.face_ratio ?? 0.68
  const spine_ratio = faces?.spine_ratio ?? 0.07
  const thickness = clamp(Math.round(spine_ratio * BOOK_HEIGHT), 12, 80)
  const depth = clamp(Math.round(face_ratio * BOOK_HEIGHT), 80, 500)
  const front = faces?.front ?? thumb
  const back = faces?.back
  const spine = faces?.spine

  const style = {
    '--book-height': `${BOOK_HEIGHT}px`,
    '--book-thickness': `${thickness}px`,
    '--book-depth': `${depth}px`,
  } as CSSProperties

  function activate() {
    if (!expanded) {
      onExpand()
      return
    }
    const event = get_click_event()
    if (event !== null) {
      onOpen(item, event)
    }
  }

  return (
    <div
      className={`book-3d-slot ${expanded ? 'is-expanded' : ''}`}
      style={style}
    >
      <div className="book-pull">
        <div
          ref={cover_ref}
          className={`book-3d ${loading ? 'is-loading' : ''}`}
          title={item.title}
          role="button"
          tabIndex={0}
          aria-label={item.title}
          aria-expanded={expanded}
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
              spine === null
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
              front === null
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
