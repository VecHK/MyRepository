import type { ReactNode } from 'react'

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
  const type_names = tag_info?.type_names ?? null
  if (!isBookBindingEligible(item, type_names)) {
    return <>{children}</>
  }

  const direction = getBookDirection(item, type_names)
  const landscape = isBookLandscape(item)
  const binding = getBookBinding(item)
  const show_details = !landscape && direction !== null
  const staple_count = show_details
    ? getBookStapleCount(binding, direction)
    : 0
  const is_stapled_cover = show_details && binding === 'no-spine'

  const class_names = [
    'book-binding-frame',
    'book-binding-surface',
    `is-layout-${layout}`,
    landscape ? 'is-plain-hardcover' : `is-${binding}`,
    direction !== null ? `is-${direction}` : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={class_names}>
      {children}
      {is_stapled_cover && (
        <>
          <div className="book-binding-fold" aria-hidden />
          <div className="book-binding-edge" aria-hidden>
            {Array.from({ length: staple_count }, (_, index) => (
              <span
                key={index}
                className={`book-binding-staple is-${index === 0 ? 'top' : 'bottom'}`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
