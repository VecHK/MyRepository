import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'

import { parseRawItems } from '../../../../shared/item'
import type { Item, Item_raw } from '../../../../shared/item'
import { blobUrl, requestAction } from 'web/api/action'
import { getPageDirection } from 'web/utils/page-direction'

import Spinner from '../../../components/Spinner'
import DocumentIcon from '../../Documents/DocumentIcon'
import BookBindingFrame from '../../Bookshelf/BookBindingFrame'
import { FlyingBookPreview } from '../../Bookshelf/FlyingBook'
import { getBookShadowStyle } from '../../Bookshelf/book-shadow'
import { getInitialBookFrontCoverState } from '../../Bookshelf/useBookFrontCover'
import { useBookCover } from '../shared/useBookCover'
import type { CoverClickEvent } from '../types'
import { getCoverflowGalleryChildIds } from './selection'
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
  if (item.role === 'dir' || item.role === 'doc') {
    return (
      <div className={`cover-shower-unknown cover-shower-unknown--${layout} document-cover`}>
        <DocumentIcon role={item.role} />
        <span>{item.title}</span>
      </div>
    )
  }
  if (item.cover !== null) {
    return (
      <img
        className={`library-${layout}-cover-image cover-shower-common-image`}
        alt={item.title}
        src={blobUrl(item.cover.blob_id)}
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
        src={blobUrl(item.cover.blob_id)}
      />
      {layout === 'grid' && (
        <div className="cover-shower-picture-caption">{item.title}</div>
      )}
    </div>
  )
}

function PictureCoverFlowContent({ item }: { item: Item }) {
  const [failed_original, setFailedOriginal] = useState(false)
  const [failed_cover, setFailedCover] = useState(false)

  useEffect(() => {
    setFailedOriginal(false)
    setFailedCover(false)
  }, [item.id])

  const original = item.blob_id
  const use_original = original !== null && !failed_original
  const source_file = use_original
    ? original
    : (!failed_cover && item.cover !== null ? item.cover.blob_id : null)

  if (source_file === null) {
    return <CommonCoverContent item={item} layout="coverflow" />
  }

  return (
    <div className="coverflow-picture">
      {use_original && item.cover !== null && (
        <img
          className="coverflow-picture-backdrop"
          src={blobUrl(item.cover.blob_id)}
          alt=""
          aria-hidden="true"
        />
      )}
      <img
        className="coverflow-picture-image"
        src={blobUrl(source_file)}
        alt={item.title}
        onError={() => {
          if (use_original) {
            setFailedOriginal(true)
          } else {
            setFailedCover(true)
          }
        }}
      />
    </div>
  )
}

function GalleryCoverFlowContent({ item }: { item: Item }) {
  const child_ids = useMemo(() => getCoverflowGalleryChildIds(item), [item])
  const [children, setChildren] = useState<Item[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    setChildren(null)
    setFailed(false)
    if (child_ids.length === 0) {
      setChildren([])
      return
    }
    void requestAction('getItems', child_ids).then(raw_children => {
      if (!active) {
        return
      }
      const fetched = parseRawItems(raw_children as unknown as Item_raw[])
      const by_id = new Map(fetched.map(child => [child.id, child]))
      setChildren(child_ids.flatMap(id => {
        const child = by_id.get(id)
        return child === undefined ? [] : [child]
      }))
    }, () => {
      if (active) {
        setFailed(true)
      }
    })
    return () => {
      active = false
    }
  }, [child_ids])

  if (children === null && !failed) {
    return (
      <div className="coverflow-gallery-loading">
        <Spinner />
      </div>
    )
  }
  if (failed || children === null || children.length === 0 || children.every(child => child.cover === null)) {
    return <CommonCoverContent item={item} layout="coverflow" />
  }

  return (
    <div
      className="coverflow-gallery"
      role="group"
      aria-label={`${item.title} 的子项目预览`}
    >
      {children.map(child => (
        child.cover === null
          ? (
            <div
              key={child.id}
              className="coverflow-gallery-tile"
              aria-label={`unknown item. title=${child.title}`}
            >
              <span>unknown item</span>
            </div>
          )
          : (
            <img
              key={child.id}
              className="coverflow-gallery-thumb"
              src={blobUrl(child.cover.blob_id)}
              alt={child.title}
            />
          )
      ))}
    </div>
  )
}

const CoverShower = forwardRef<CoverShowerHandle, CoverShowerProps>(
  function CoverShower({ item, kind, layout }, ref) {
    const cover_ref = useRef<HTMLDivElement>(null)
    const click_thumb = useMemo(() => {
      if (kind === 'book' || kind === 'book3d') {
        const front = getInitialBookFrontCoverState(
          item,
          getPageDirection(item) ?? 'rtl',
        )
        if (front.url !== null) {
          return front.url
        }
      }
      return item.cover === null ? '' : blobUrl(item.cover.blob_id)
    }, [item, kind])

    useImperativeHandle(ref, () => ({
      get_click_event: () => {
        const cover = cover_ref.current
        if (cover === null) {
          return null
        }
        const picture = kind === 'picture'
          ? cover.querySelector<HTMLElement>(
              '.coverflow-picture-image, .cover-shower-picture-image',
            )
          : kind === 'book3d'
            ? cover.querySelector<HTMLElement>('.flying-front-face')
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
          kind === 'book3d'
            ? <FlyingBookPreview item={item} />
            : kind === 'book'
            ? <BookCoverContent item={item} layout={layout} />
            : kind === 'picture'
              ? (layout === 'coverflow'
                ? <PictureCoverFlowContent item={item} />
                : <PictureCoverContent item={item} layout={layout} />)
              : kind === 'gallery' && layout === 'coverflow'
                ? <GalleryCoverFlowContent item={item} />
              : <CommonCoverContent item={item} layout={layout} />
        }
      </div>
    )
  },
)

export default CoverShower
