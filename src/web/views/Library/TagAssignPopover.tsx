import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
  type UIEvent,
} from 'react'
import { createPortal } from 'react-dom'

import type { Tag, TagID } from 'server/core/Tag'
import { useTagSearchPages } from 'web/hooks/useTagSearchPages'

import { computePopoverPosition, type PopoverSide } from './shared/menu-position'

const ARROW_WIDTH = 16
const ARROW_HEIGHT = 9

function PopoverArrow({ side, at }: { side: PopoverSide; at: number }) {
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
      className="library-tag-assign-arrow"
      style={{
        left: vertical ? along : side === 'right' ? out : beyond,
        top: vertical ? (side === 'bottom' ? out : beyond) : along,
        transform: `translate(-50%, -50%) rotate(${rotate}deg)`,
      }}
    >
      <path
        d={`M0 ${ARROW_HEIGHT} L${ARROW_WIDTH / 2} 1 L${ARROW_WIDTH} ${ARROW_HEIGHT} Z`}
        className="library-tag-assign-arrow-fill"
      />
      <path
        d={`M0 ${ARROW_HEIGHT - 1} L${ARROW_WIDTH / 2} 1 L${ARROW_WIDTH} ${ARROW_HEIGHT - 1}`}
        className="library-tag-assign-arrow-stroke"
      />
    </svg>
  )
}

export default function TagAssignPopover({
  anchor_ref,
  panel_ref,
  item_title,
  item_tags,
  on_toggle_tag,
}: {
  anchor_ref: RefObject<HTMLElement>
  panel_ref: RefObject<HTMLDivElement>
  item_title: string
  item_tags: TagID[]
  on_toggle_tag: (tag: Tag) => void | Promise<void>
}) {
  const search = useTagSearchPages()
  const title_id = useId()
  const list_ref = useRef<HTMLDivElement>(null)
  const search_input_ref = useRef<HTMLInputElement>(null)
  const [pending_tag_id, setPendingTagId] = useState<TagID | null>(null)
  const [placement, setPlacement] = useState<{
    top: number
    left: number
    side: PopoverSide
    arrow: number
  } | null>(null)
  const has_placement = placement !== null

  useLayoutEffect(() => {
    const anchor = anchor_ref.current
    const panel = panel_ref.current
    if (anchor === null || panel === null) {
      return
    }

    function update_position() {
      if (anchor === null || panel === null) {
        return
      }
      const anchor_rect = anchor.getBoundingClientRect()
      if (anchor_rect.width === 0 && anchor_rect.height === 0) {
        return
      }
      const next = computePopoverPosition({
        trigger: anchor_rect,
        panel: panel.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        gap: 24,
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
      observer.observe(panel)
    }

    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
      observer?.disconnect()
    }
  }, [anchor_ref, panel_ref])

  useLayoutEffect(() => {
    if (has_placement) {
      search_input_ref.current?.focus({ preventScroll: true })
    }
  }, [has_placement])

  useEffect(() => {
    if (list_ref.current !== null) {
      list_ref.current.scrollTop = 0
    }
  }, [search.query])

  async function toggle_tag(tag: Tag) {
    if (pending_tag_id !== null) {
      return
    }
    setPendingTagId(tag.id)
    try {
      await on_toggle_tag(tag)
    } finally {
      setPendingTagId(null)
    }
  }

  function on_list_scroll(event: UIEvent<HTMLDivElement>) {
    const target = event.currentTarget
    if (target.scrollHeight - target.scrollTop - target.clientHeight < 160) {
      void search.load_more()
    }
  }

  const panel_style: CSSProperties = placement === null
    ? { visibility: 'hidden' }
    : { top: placement.top, left: placement.left }

  return createPortal(
    <div
      ref={panel_ref}
      className="library-tag-assign"
      role="dialog"
      aria-labelledby={title_id}
      tabIndex={-1}
      style={panel_style}
    >
      <h2 id={title_id} className="library-tag-assign-title">
        Assign tags to “{item_title}”
      </h2>
      <label className="library-tag-assign-search">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" />
        </svg>
        <input
          ref={search_input_ref}
          type="search"
          value={search.query}
          aria-label="搜索 tag"
          placeholder="搜索 tag…"
          autoComplete="off"
          spellCheck={false}
          onChange={event => search.setQuery(event.target.value)}
        />
      </label>
      <div
        ref={list_ref}
        className="library-tag-assign-list"
        role="group"
        aria-label="tag 列表"
        onScroll={on_list_scroll}
      >
        {search.loading
          ? <div className="library-tag-assign-message">加载中…</div>
          : search.tags.length === 0
            ? search.error === null
              ? <div className="library-tag-assign-message">没有找到 tag</div>
              : null
            : search.tags.map(tag => {
              const applied = item_tags.includes(tag.id)
              const pending = pending_tag_id !== null
              return (
                <button
                  key={tag.id}
                  type="button"
                  role="checkbox"
                  aria-checked={applied}
                  aria-disabled={pending}
                  className={[
                    'library-tag-assign-option',
                    applied ? 'is-applied' : '',
                    tag.id === pending_tag_id ? 'is-pending' : '',
                  ].filter(Boolean).join(' ')}
                  onClick={() => { void toggle_tag(tag) }}
                >
                  <span className="library-tag-assign-check" aria-hidden="true">
                    {applied && (
                      <svg viewBox="0 0 16 16" fill="none">
                        <path
                          d="m3.5 8.2 2.8 2.8 6.2-6.2"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                  <span className="library-tag-assign-name">{tag.name}</span>
                </button>
              )
            })}
        {!search.loading && search.error !== null && (
          <div className="library-tag-assign-message is-error" role="alert">
            <span>{search.error}</span>
            <button type="button" onClick={search.retry}>重试</button>
          </div>
        )}
        {!search.loading && search.loading_more && (
          <div className="library-tag-assign-message">加载中…</div>
        )}
      </div>
      {placement !== null && (
        <PopoverArrow side={placement.side} at={placement.arrow} />
      )}
    </div>,
    document.body,
  )
}
