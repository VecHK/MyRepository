import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

import { item_tag_ids } from '../../../../shared/item'
import type { Item, ItemID } from '../../../../shared/item'
import type { Tag } from '../../../../shared/tag'
import { requestAction } from 'web/api/action'

import CoverShower from '../cover-shower/CoverShower'
import { resolveCoverShower } from '../cover-shower/selection'
import {
  getTagStickerTilt,
  getTagStickerTone,
  TagStickerIcon,
} from '../../sidebar-tag-sticker'
import { useLibraryTagInfo } from './LibraryTagContext'
import { computePopoverPosition, type PopoverPosition } from '../../../utils/menu-position'

type ParentInfo = {
  item: Item
  tags: Tag[]
}

const ARROW_WIDTH = 16
const ARROW_HEIGHT = 9

function ParentTooltipArrow({
  side,
  at,
}: {
  side: PopoverPosition['side']
  at: number
}) {
  const vertical = side === 'top' || side === 'bottom'
  const rotate = { bottom: 0, top: 180, right: -90, left: 90 }[side]
  const out = `${-(ARROW_HEIGHT / 2 - 1)}px`
  const beyond = `calc(100% + ${ARROW_HEIGHT / 2 - 1}px)`
  const along = `clamp(${14 + ARROW_WIDTH / 2}px, ${at}px, calc(100% - ${14 + ARROW_WIDTH / 2}px))`

  return (
    <svg
      aria-hidden="true"
      width={ARROW_WIDTH}
      height={ARROW_HEIGHT}
      viewBox={`0 0 ${ARROW_WIDTH} ${ARROW_HEIGHT}`}
      className="library-parent-tooltip-arrow"
      style={{
        left: vertical ? along : side === 'right' ? out : beyond,
        top: vertical ? (side === 'bottom' ? out : beyond) : along,
        transform: `translate(-50%, -50%) rotate(${rotate}deg)`,
      }}
    >
      <path
        d={`M0 ${ARROW_HEIGHT} L${ARROW_WIDTH / 2} 1 L${ARROW_WIDTH} ${ARROW_HEIGHT} Z`}
        className="library-parent-tooltip-arrow-fill"
      />
      <path
        d={`M0 ${ARROW_HEIGHT - 1} L${ARROW_WIDTH / 2} 1 L${ARROW_WIDTH} ${ARROW_HEIGHT - 1}`}
        className="library-parent-tooltip-arrow-stroke"
      />
    </svg>
  )
}

export default function ParentItemButton({ parent_id }: { parent_id: ItemID }) {
  const anchor_ref = useRef<HTMLButtonElement>(null)
  const tooltip_ref = useRef<HTMLDivElement>(null)
  const tooltip_id = useId()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [parent_info, setParentInfo] = useState<ParentInfo | null>(null)
  const [placement, setPlacement] = useState<PopoverPosition | null>(null)
  const tag_info = useLibraryTagInfo()
  const parent_cover_kind = parent_info === null
    ? null
    : tag_info === null
      ? 'common'
      : resolveCoverShower(parent_info.item, tag_info, 'grid')

  useEffect(() => {
    if (!open || parent_info !== null) {
      return
    }
    let cancelled = false
    setLoading(true)
    setError(false)
    void (async () => {
      try {
        const parent = await requestAction('getItem', { item_id: parent_id })
        const tags = await Promise.all(
          item_tag_ids(parent).map(tag_id => requestAction('getTag', { tag_id })),
        )
        if (!cancelled) {
          setParentInfo({ item: parent, tags })
        }
      } catch (load_error) {
        console.error('加载父项目失败', load_error)
        if (!cancelled) {
          setError(true)
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, parent_id, parent_info])

  useEffect(() => {
    if (!open) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      const target = event.target as Node
      if (
        anchor_ref.current?.contains(target)
        || tooltip_ref.current?.contains(target)
      ) {
        return
      }
      setOpen(false)
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      setOpen(false)
      anchor_ref.current?.focus()
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) {
      return
    }
    const anchor = anchor_ref.current
    const tooltip = tooltip_ref.current
    if (anchor === null || tooltip === null) {
      return
    }
    function update_position() {
      if (anchor === null || tooltip === null) {
        return
      }
      const next = computePopoverPosition({
        trigger: anchor.getBoundingClientRect(),
        panel: tooltip.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        preferred_side: 'bottom',
        gap: 8,
      })
      setPlacement(current => (
        current !== null
        && current.top === next.top
        && current.left === next.left
        && current.side === next.side
        && current.arrow === next.arrow
          ? current
          : next
      ))
    }
    update_position()
    window.addEventListener('resize', update_position)
    window.addEventListener('scroll', update_position, true)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_position)
      observer.observe(anchor)
      observer.observe(tooltip)
    }
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
      observer?.disconnect()
    }
  }, [error, loading, open, parent_info])

  const tooltip_style: CSSProperties = placement === null
    ? { visibility: 'hidden' }
    : { top: placement.top, left: placement.left }

  return (
    <>
      <button
        ref={anchor_ref}
        type="button"
        className="library-parent-item-button"
        aria-label="查看父项目"
        aria-describedby={open ? tooltip_id : undefined}
        aria-expanded={open}
        onClick={event => {
          event.stopPropagation()
          setOpen(value => !value)
        }}
        onDoubleClick={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
      >
        <svg
          className="library-parent-item-button-icon"
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 5v8a4 4 0 0 0 4 4h10" />
          <path d="m15 13 4 4-4 4" />
        </svg>
      </button>
      {open && createPortal(
        <div
          ref={tooltip_ref}
          id={tooltip_id}
          className="library-parent-tooltip"
          role="tooltip"
          style={tooltip_style}
        >
          {placement !== null && (
            <ParentTooltipArrow
              side={placement.side}
              at={placement.arrow}
            />
          )}
          <div className="library-parent-tooltip-scroll">
          {loading && (
            <div className="library-parent-tooltip-message">正在加载父项目…</div>
          )}
          {error && (
            <div className="library-parent-tooltip-message is-error">
              父项目加载失败
            </div>
          )}
          {parent_info !== null && (
            <>
              <div className="library-parent-tooltip-label">父项目</div>
              <div className="library-parent-tooltip-body">
                <div className="library-parent-tooltip-cover">
                  {parent_cover_kind !== null && (
                    <CoverShower
                      item={parent_info.item}
                      kind={parent_cover_kind}
                      layout="grid"
                    />
                  )}
                </div>
                <div className="library-parent-tooltip-info">
                  <h2 className="library-parent-tooltip-title">
                    {parent_info.item.title}
                  </h2>
                  {parent_info.tags.length > 0 && (
                    <div className="library-parent-tooltip-tags">
                      {parent_info.tags.map(tag => (
                        <span
                          key={tag.id}
                          className="sidebar-tag-sticker library-parent-tooltip-tag"
                          data-tone={getTagStickerTone(tag)}
                          style={{
                            '--tag-tilt': `${getTagStickerTilt(tag.id)}deg`,
                          } as CSSProperties}
                        >
                          <span className="sidebar-tag-sticker-copy">
                            <TagStickerIcon className="sidebar-tag-sticker-icon" />
                            <span className="sidebar-tag-sticker-label">{tag.title}</span>
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
