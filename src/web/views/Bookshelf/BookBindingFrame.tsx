import { useId, type CSSProperties, type ReactNode } from 'react'

import type { Item } from '../../../shared/item'
import { useLibraryTagInfo } from '../Library/shared/LibraryTagContext'
import {
  getBookBinding,
  getBookDirection,
  getBookStapleCount,
  isBookBindingEligible,
  isBookLandscape,
} from './book-binding'
import './book-binding.scss'

const BOOK_BINDING_FILTER_SCALE_LARGE = 4
const BOOK_BINDING_FILTER_SCALE_SMALL = 3

type BindingFrameStyle = CSSProperties & {
  '--book-binding-uneven-filter': string
}

export type BookBindingLayout = 'rack' | 'home' | 'grid' | 'list' | 'coverflow'

export default function BookBindingFrame({
  item,
  layout,
  children,
}: {
  item: Item
  layout: BookBindingLayout
  children: ReactNode
}) {
  const tag_info = useLibraryTagInfo()
  const filter_seed = useId()
  const eligible = isBookBindingEligible(item)
  const direction = eligible
    ? getBookDirection(item, tag_info?.type_names ?? null)
    : null
  const binding = getBookBinding(item)
  const landscape = eligible && isBookLandscape(item)
  const show_details = eligible && !landscape && direction !== null
  const has_frame = eligible && (landscape || show_details)

  if (!has_frame) {
    return <>{children}</>
  }

  const class_names = [
    'book-binding-frame',
    'book-binding-surface',
    `is-layout-${layout}`,
    layout !== 'rack' ? 'is-creaseless' : '',
    landscape ? 'is-plain-hardcover' : '',
    show_details ? `is-${binding}` : '',
    direction !== null ? `is-${direction}` : '',
  ].filter(Boolean).join(' ')

  const staple_count = show_details
    ? getBookStapleCount(binding, direction)
    : 0
  const is_stapled_cover = show_details && binding === 'no-spine'
  const filter_scale = layout === 'rack' || layout === 'coverflow'
    ? BOOK_BINDING_FILTER_SCALE_LARGE
    : layout === 'home' || layout === 'grid'
      ? BOOK_BINDING_FILTER_SCALE_SMALL
      : 0
  const show_uneven_filter = is_stapled_cover && filter_scale > 0
  const filter_id = `book-binding-uneven-${filter_seed.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const style = show_uneven_filter
    ? {
        '--book-binding-uneven-filter': `url(#${filter_id})`,
      } as BindingFrameStyle
    : undefined

  return (
    <div className={class_names} style={style}>
      {show_uneven_filter && (
        <svg className="book-binding-filter-defs" aria-hidden focusable="false">
          <defs>
            <filter
              id={filter_id}
              x="-4%"
              y="-4%"
              width="108%"
              height="108%"
            >
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.008 0.016"
                numOctaves="1"
                seed="7"
                result="noise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="noise"
                scale={filter_scale}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      )}
      {show_details && binding === 'no-spine' && (
        <div className="book-binding-edge" aria-hidden>
          {Array.from({ length: staple_count }, (_, index) => (
            <span
              key={index}
              className={`book-binding-staple is-${index === 0 ? 'top' : 'bottom'}`}
            />
          ))}
        </div>
      )}
      {children}
      {show_details && binding === 'spine' && (
        <div className="book-binding-impressions" aria-hidden />
      )}
      {is_stapled_cover && (
        <div className="book-binding-uneven" aria-hidden />
      )}
    </div>
  )
}
