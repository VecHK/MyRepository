import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import type { Item } from '../../../shared/item'
import type { CoverClickEvent } from '../Library/types'
import HomeBook from './HomeBook'
import type { HomeShelfState } from './useHomeShelves'

const SHELF_SCROLL_DISTANCE_RATIO = 0.8

export default function HomeShelf({
  title,
  subtitle,
  controls,
  state,
  onOpen,
  render_items,
  scroll_class,
  shelf_board,
  overlay,
  hide_header,
}: {
  title: string
  subtitle?: string
  controls?: ReactNode
  state: HomeShelfState
  onOpen: (item: Item, event: CoverClickEvent) => void
  render_items?: (items: Item[]) => ReactNode
  scroll_class?: string
  shelf_board?: boolean
  overlay?: ReactNode
  hide_header?: boolean
}) {
  const scroll_ref = useRef<HTMLDivElement>(null)
  const [can_scroll_left, setCanScrollLeft] = useState(false)
  const [can_scroll_right, setCanScrollRight] = useState(false)

  function update_scroll_edges() {
    const scroller = scroll_ref.current
    if (scroller === null) {
      return
    }
    setCanScrollLeft(scroller.scrollLeft > 1)
    setCanScrollRight(
      scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1,
    )
  }

  useLayoutEffect(() => {
    update_scroll_edges()
    const scroller = scroll_ref.current
    if (scroller === null) {
      return
    }
    const observer = new ResizeObserver(update_scroll_edges)
    observer.observe(scroller)
    window.addEventListener('resize', update_scroll_edges)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update_scroll_edges)
    }
  }, [state.items])

  function scroll(direction: -1 | 1) {
    const scroller = scroll_ref.current
    if (scroller === null) {
      return
    }
    scroller.scrollBy({
      left: direction * scroller.clientWidth * SHELF_SCROLL_DISTANCE_RATIO,
      behavior: 'smooth',
    })
  }

  return (
    <section className="home-shelf">
      {hide_header !== true && (
        <div className="home-shelf-header">
          <div>
            <h2>{title}</h2>
            {subtitle !== undefined && <p>{subtitle}</p>}
          </div>
          {controls !== undefined && (
            <div className="home-shelf-controls">{controls}</div>
          )}
        </div>
      )}

      {
        state.loading
          ? <div className="home-shelf-message">加载中…</div>
          : state.error !== null
            ? <div className="home-shelf-message home-shelf-error">加载失败</div>
            : state.items.length === 0
              ? <div className="home-shelf-message">暂无项目</div>
              : (
                <div className={`home-shelf-scroll-wrap ${overlay !== undefined ? 'has-rack-layers' : ''}`}>
                  <button
                    type="button"
                    className="home-shelf-arrow home-shelf-arrow-left"
                    aria-label={`向左滚动 ${title}`}
                    disabled={!can_scroll_left}
                    onClick={() => scroll(-1)}
                  >‹</button>
                  <div
                    className={`home-shelf-scroll ${scroll_class ?? ''}`}
                    ref={scroll_ref}
                    onScroll={update_scroll_edges}
                  >
                    {
                      render_items === undefined
                        ? state.items.map(item => (
                          <Fragment key={item.id}>
                            <HomeBook item={item} onOpen={onOpen} />
                          </Fragment>
                        ))
                        : render_items(state.items)
                    }
                  </div>
                  {shelf_board === true && <div className="bookshelf-board" aria-hidden />}
                  <button
                    type="button"
                    className="home-shelf-arrow home-shelf-arrow-right"
                    aria-label={`向右滚动 ${title}`}
                    disabled={!can_scroll_right}
                    onClick={() => scroll(1)}
                  >›</button>
                  {overlay}
                </div>
              )
      }
    </section>
  )
}
