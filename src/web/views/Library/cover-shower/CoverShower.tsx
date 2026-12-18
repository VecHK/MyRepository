import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import { getPageDirection } from 'web/utils/page-direction'

import BookBindingFrame from '../../Bookshelf/BookBindingFrame'
import { getBookShadowStyle } from '../../Bookshelf/book-shadow'
import { getInitialBookFrontCoverState } from '../../Bookshelf/useBookFrontCover'
import { useBookCover } from '../shared/useBookCover'
import type { CoverClickEvent } from '../types'
import type { CoverShowerKind, CoverShowerLayout } from './selection'
import './CoverShower.scss'

export type CoverShowerHandle = {
  get_click_event(): CoverClickEvent | null
}

type CoverShowerProps = {
  item: Item
  kind: CoverShowerKind
  layout: CoverShowerLayout
}

function CommonCoverContent({
  item,
  layout,
}: {
  item: Item
  layout: CoverShowerLayout
}) {
  if (item.cover !== null) {
    return (
      <img
        className={`library-${layout}-cover-image cover-shower-common-image`}
        alt={item.title}
        src={fileId2Url(item.cover)}
      />
    )
  }

  return (
    <div
      className={`cover-shower-unknown cover-shower-unknown--${layout}`}
      role="img"
      aria-label={`unknown item. title=${item.title}`}
    >
      <span className="cover-shower-unknown-label">unknown item</span>
      <span className="cover-shower-unknown-title">title={item.title}</span>
    </div>
  )
}

function BookCoverContent({
  item,
  layout,
}: {
  item: Item
  layout: CoverShowerLayout
}) {
  const { thumb, thumb_loaded, has_display_cover } = useBookCover(item)
  const shadow_style = getBookShadowStyle(item)

  return (
    <BookBindingFrame item={item} layout={layout}>
      {
        !has_display_cover
          ? (
            <div
              className={`library-${layout}-cover-placeholder book-binding-image`}
              style={shadow_style}
            />
          )
          : (
            <img
              className={`library-${layout}-cover-image book-binding-image`}
              alt={item.title}
              src={thumb}
              style={{
                opacity: thumb_loaded ? 1 : 0,
                ...shadow_style,
              }}
            />
          )
      }
    </BookBindingFrame>
  )
}

function PictureCoverContent({
  item,
  layout,
}: {
  item: Item
  layout: CoverShowerLayout
}) {
  if (item.cover === null) {
    return <CommonCoverContent item={item} layout={layout} />
  }
  return (
    <div className={`cover-shower-picture cover-shower-picture--${layout}`}>
      <img
        className="cover-shower-picture-image"
        alt={item.title}
        src={fileId2Url(item.cover)}
      />
      {layout === 'grid' && (
        <div className="cover-shower-picture-caption">{item.title}</div>
      )}
    </div>
  )
}

const CoverShower = forwardRef<CoverShowerHandle, CoverShowerProps>(
  function CoverShower({ item, kind, layout }, ref) {
    const cover_ref = useRef<HTMLDivElement>(null)
    const click_thumb = useMemo(() => {
      if (kind === 'book') {
        const front = getInitialBookFrontCoverState(
          item,
          getPageDirection(item) ?? 'rtl',
        )
        if (front.url !== null) {
          return front.url
        }
      }
      return item.cover === null ? '' : fileId2Url(item.cover)
    }, [item, kind])

    useImperativeHandle(ref, () => ({
      get_click_event: () => {
        const cover = cover_ref.current
        if (cover === null) {
          return null
        }
        const picture = kind === 'picture'
          ? cover.querySelector<HTMLElement>('.cover-shower-picture-image')
          : null
        const rect = (picture ?? cover).getBoundingClientRect()
        return {
          from: {
            height: rect.height,
            width: rect.width,
            top: rect.top,
            left: rect.left,
          },
          thumbBlobUrl: click_thumb,
        }
      },
    }), [click_thumb])

    return (
      <div
        ref={cover_ref}
        className={`library-${layout}-cover cover-shower cover-shower--${kind} cover-shower--${layout}`}
        title={item.title}
      >
        {
          kind === 'book'
            ? <BookCoverContent item={item} layout={layout} />
            : kind === 'picture'
              ? <PictureCoverContent item={item} layout={layout} />
              : <CommonCoverContent item={item} layout={layout} />
        }
      </div>
    )
  },
)

export default CoverShower
