import type { FileID } from 'server/core/File'
import { itemID } from 'server/core/Item'
import type { Item, ItemID } from 'server/core/Item'
import './style.scss'
import { fileId2Url, requestAction } from 'web/api/action'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { concurrentMap } from 'vait/legacy'
import { LAST_READ_POSITION_ATTRIBUTE, normalizeLastReadPosition } from './last-read'

export type MangaViewerDetail = {
  direction: 'rtl' | 'ltr'
  item_id: ItemID
  // items: ItemID[]
}

type Props = {
  detail: MangaViewerDetail,
  onCancel: () => void
}

export default function MangaViewer(p: {
  detail: MangaViewerDetail | null,
  onCancel: () => void
 }) {
  if (p.detail === null) {
    return <></>
  } else {
    return <MangaViewerFrame {...{ ...p, detail: p.detail }} />
  }
}

type ViewerImage = {
  id: ItemID
  failure: string | null
  src: string
  width: number
  height: number
}
const failureImage = (id: ItemID, failure: string | null): ViewerImage => ({
  id, failure, src: '', width: 0, height: 0
})

function MangaViewerFrame({ onCancel, detail }: Props) {
  const [show_menu, showMenu] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const [loaded, setLoaded] = useState(false)
  const [total_number, setTotalNumber] = useState(window.innerWidth)
  const [scroll_number, setScrollNumber] = useState(0)
  const [images, setImages] = useState<ViewerImage[]>([])
  // const [offset_top_table, setOffsetTopTable] = useState<Record<ItemID, number>>({})

  const offset_table = useRef<Record<ItemID, number>>({})
  const viewer_ref = useRef<HTMLDivElement>(null)
  const page_refs = useRef<Map<ItemID, HTMLImageElement>>(new Map())
  const manga_item_ref = useRef<Item | null>(null)
  const current_page_ref = useRef<ItemID | null>(null)
  const saved_page_ref = useRef<ItemID | null>(null)
  const pending_page_ref = useRef<ItemID | null>(null)
  const save_timer_ref = useRef<number | null>(null)
  const scroll_frame_ref = useRef<number | null>(null)
  const restore_frame_ref = useRef<number | null>(null)
  const restoring_ref = useRef(false)
  const restored_ref = useRef(false)
  const [initial_page, setInitialPage] = useState<ItemID | null>(null)

  const fetchImages = useCallback(async function fetchImages(ids: ItemID[]) {
    const items = await requestAction('getItems', ids)
    const collected = await concurrentMap<Item, ViewerImage>(10, items, async (item) => {
      if (Array.isArray(item.original)) {
        alert('项目中含有多项目的item')
        onCancel()
        throw new Error('项目中含有多项目的item')
      } else {
        if (item.original !== null) {
          const { width, height } = item.attributes
          const attribute_has_dim = Boolean(width && height)

          if (!attribute_has_dim) {
            const dim = await requestAction('imageDimession', item.original)
            if (dim.width && dim.height) {
              await requestAction('updateItem', {
                id: item.id,
                data: {
                  attributes: {
                    ...item.attributes,
                    orientation: (dim.orientation === undefined) ? -1 : dim.orientation,
                    width: dim.width,
                    height: dim.height,
                  }
                }
              })
              return {
                id: item.id,
                failure: null,
                src: fileId2Url(item.original),
                width: dim.width,
                height: dim.height,
              }
            } else {
              return failureImage(item.id, `图像尺寸有误(width=${dim.width})(height=${dim.height})`)
            }
          } else {
            return {
              id: item.id,
              failure: null,
              src: fileId2Url(item.original),
              width: Number(width),
              height: Number(height),
            }
          }
        } else {
          return failureImage(item.id, '这个item的文件好像被删除了')
        }
      }
    })
    setImages(collected)
  }, [onCancel])

  const persistPage = useCallback((page_id: ItemID) => {
    const manga_item = manga_item_ref.current
    if (manga_item === null || saved_page_ref.current === page_id) {
      return
    }

    saved_page_ref.current = page_id
    requestAction('updateItem', {
      id: manga_item.id,
      data: {
        attributes: {
          ...manga_item.attributes,
          last_read_position: page_id,
        },
      },
    }).catch(error => {
      console.warn('保存阅读位置失败', error)
      if (saved_page_ref.current === page_id) {
        saved_page_ref.current = null
      }
    })
  }, [])

  const scheduleSave = useCallback((page_id: ItemID) => {
    pending_page_ref.current = page_id
    if (save_timer_ref.current !== null) {
      window.clearTimeout(save_timer_ref.current)
    }
    save_timer_ref.current = window.setTimeout(() => {
      save_timer_ref.current = null
      const pending = pending_page_ref.current
      if (pending !== null) {
        persistPage(pending)
      }
    }, 10000)
  }, [persistPage])

  const updateCurrentPage = useCallback((save: boolean = true) => {
    const elements = document.elementsFromPoint(
      window.innerWidth / 2,
      window.innerHeight / 2,
    )
    const page = elements.find(el => (
      el instanceof HTMLElement && el.classList.contains('manga-page')
    )) as HTMLImageElement | undefined
    const raw_item_id = page?.dataset.itemId
    if (raw_item_id === undefined) {
      return
    }

    const numeric_item_id = Number(raw_item_id)
    if (!Number.isSafeInteger(numeric_item_id)) {
      return
    }

    const page_id = itemID(numeric_item_id)
    if (current_page_ref.current === page_id) {
      return
    }
    current_page_ref.current = page_id

    if (save && !restoring_ref.current) {
      scheduleSave(page_id)
    } else {
      saved_page_ref.current = page_id
    }
  }, [scheduleSave])

  const scheduleCurrentPageUpdate = useCallback(() => {
    if (scroll_frame_ref.current !== null) {
      return
    }
    scroll_frame_ref.current = window.requestAnimationFrame(() => {
      scroll_frame_ref.current = null
      updateCurrentPage()
    })
  }, [updateCurrentPage])

  const scrollToPage = useCallback((page_id: ItemID) => {
    const viewer = viewer_ref.current
    const target = page_refs.current.get(page_id)
    if (viewer === null || target === undefined) {
      return
    }

    const viewer_rect = viewer.getBoundingClientRect()
    const target_rect = target.getBoundingClientRect()
    if (target_rect.width <= 0) {
      return
    }

    viewer.scrollLeft += (
      (target_rect.left + target_rect.width / 2) -
      (viewer_rect.left + viewer.clientWidth / 2)
    )
  }, [])

  const flushSave = useCallback(() => {
    if (save_timer_ref.current !== null) {
      window.clearTimeout(save_timer_ref.current)
      save_timer_ref.current = null
    }
    const page_id = current_page_ref.current
    if (page_id !== null) {
      persistPage(page_id)
    }
  }, [persistPage])

  useEffect(() => {
    return () => {
      flushSave()
      if (scroll_frame_ref.current !== null) {
        window.cancelAnimationFrame(scroll_frame_ref.current)
        scroll_frame_ref.current = null
      }
      if (restore_frame_ref.current !== null) {
        window.cancelAnimationFrame(restore_frame_ref.current)
        restore_frame_ref.current = null
      }
    }
  }, [flushSave])

  useEffect(() => {
    requestAction('getItem', { item_id: detail.item_id }).then(item => {
      if (!Array.isArray(item.original)) {
        alert('这似乎并不是一个多项目的item')
        onCancel()
      } else {
        const page_ids = item.original
        const resume_page = normalizeLastReadPosition(
          item.attributes[LAST_READ_POSITION_ATTRIBUTE],
          page_ids,
        )
        const start_page = resume_page ?? page_ids[0] ?? null

        manga_item_ref.current = item
        saved_page_ref.current = start_page
        setInitialPage(start_page)

        fetchImages(page_ids).then(() => {
          setLoaded(true)
        })
      }
    })
  }, [detail.item_id, fetchImages, onCancel])

  useEffect(() => {
    if (!loaded || images.length === 0 || restored_ref.current) {
      return
    }
    restored_ref.current = true
    restoring_ref.current = true

    if (initial_page !== null) {
      scrollToPage(initial_page)
    }

    restore_frame_ref.current = window.requestAnimationFrame(() => {
      restore_frame_ref.current = null
      updateCurrentPage(false)
      restoring_ref.current = false
    })
  }, [loaded, images.length, initial_page, scrollToPage, updateCurrentPage])

  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        flushSave()
        onCancel()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [flushSave, onCancel])

  useEffect(() => {
    if (!loaded) { return }

    const viewer_el = viewer_ref.current
    if (viewer_el) {
      // viewer_el.scrollLeft = scroll_number
    }
    // console.log('ref', ref)
    // console.log('eff', total_number, scroll_number, offset_table.current)
  }, [loaded, scroll_number, total_number])

  const refreshSrcTable = useCallback(() => {
    if (!loaded) { return {} }
    else {
      const tab: Record<ItemID, string> = {}
      const scroll_top = scroll_number
      const scroll_bottom_point = scroll_top + window.innerWidth

      for (const image_id_str in offset_table.current) {
        const image_last_offset = offset_table.current[image_id_str]

        const idx = images.map(i => i.id).indexOf(itemID(Number(image_id_str)))

        const image_el_width = scaleHeight(innerHeight, images[idx].width, images[idx].height)

        // 如果不设置余量，那么图片要刚能被看到的瞬间才加载，会有点卡顿感
        // 所以设置了一些余量，通常是页面宽度的两三倍，这样在边看的时候
        // 就会提前加载图片了（不要全部加载，会占用很多的内存）
        const over = innerWidth * 2

        if (image_el_width < innerWidth) {
          if (
            (image_last_offset < 0) &&
            ((image_last_offset + image_el_width) >= (0 - over))
          ) {
            tab[image_id_str] = images[idx].src
          } else if (
            (image_last_offset >= 0) &&
            (image_last_offset < (innerWidth + over))
          ) {
            tab[image_id_str] = images[idx].src
          }
        } else {
          if (
            (image_last_offset < 0) &&
            ((image_last_offset + innerWidth) <= (image_el_width + over))
          ) {
            tab[image_id_str] = images[idx].src
          }
          else if (
            (image_last_offset >= 0) &&
            (image_last_offset < (innerWidth + over))
          ) {
            tab[image_id_str] = images[idx].src
          }
        }
      }
      return tab
    }
  }, [images, loaded, scroll_number])

  const [src_table, setSrcTable] = useState<Record<ItemID, string>>({})

  useEffect(() => {
    if (loaded) {
      setSrcTable(refreshSrcTable())
    }
  }, [loaded, refreshSrcTable])

  return (
    <div
      className="manga-viewer"
      ref={viewer_ref}
      onClick={() => {

      }}
      onScroll={ev => {
        // console.log(ev.currentTarget.scrollWidth)
        setTotalNumber(ev.currentTarget.scrollWidth)
        setScrollNumber(ev.currentTarget.scrollLeft)
        scheduleCurrentPageUpdate()
      }}
    >
      {images.map(image => {
        return (
          <img
            key={image.id}
            ref={el => {
              if (el) {
                page_refs.current.set(image.id, el)
                // 从 offsetLeft 取值好像不太对劲，用
                // getBoundingClientRect好了，里面的x还算符合语意
                offset_table.current[image.id] =
                  el.getBoundingClientRect().x

                // el.setAttribute('x', `${el.getBoundingClientRect().x}`)
                // el.setAttribute('xi', `${Math.abs(el.getBoundingClientRect().x) + innerWidth}`)
              } else {
                page_refs.current.delete(image.id)
                delete offset_table.current[image.id]
              }
            }}
            className="manga-page"
            data-item-id={image.id}
            src={src_table[image.id] || ''}
            style={{
              display: 'block',
              width: `${scaleHeight(window.innerHeight, image.width, image.height)}px`,
              // 其实要写成 ${window.innerHeight}px 才是正确的
              // 写成 100vh 是要对付 iPad 在 PWA 的显示问题，呵呵
              height: '100vh',
            }}
          />
        )
      })}
      <Menu show={show_menu} />
    </div>
  )
}

function scaleHeight(scale_height: number, width: number, height: number) {
  return scale_height * (width / height)
}

function Menu({ show }: { show: boolean }) {
  return (
    <div className='manga-viewer-menu'>

    </div>
  )
}
