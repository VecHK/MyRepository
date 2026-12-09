import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import { itemID } from 'server/core/Item'
import type { Item, ItemID } from 'server/core/Item'
import { fileId2Url, requestAction } from 'web/api/action'
import { concurrentMap } from 'vait/legacy'

import { LAST_READ_POSITION_ATTRIBUTE, normalizeLastReadPosition } from './last-read'
import ScrollContentLayer from './ScrollContentLayer'
import PageContentLayer from './PageContentLayer'
import MangaUiLayout from './MangaUiLayout'
import type { ReaderMode, ViewerImage } from './types'
import {
  DEFAULT_READER_SETTINGS,
  loadReaderSettings,
  saveReaderSettings,
  type ReaderSettings,
} from './settings'
import {
  buildSpreads,
  findOffsetPageIndex,
  getPageTurnDelta,
  getPreloadPageIndices,
  getSpreadIndexForPage,
} from './reader-layout'
import {
  getKeyboardPageDelta,
  getPointerZone,
  isPointInExpandedRect,
} from './ui-controls'
import './style.scss'

export type MangaViewerDetail = {
  direction: 'rtl' | 'ltr'
  item_id: ItemID
}

type Props = {
  detail: MangaViewerDetail
  onCancel: () => void
}

export default function MangaViewer(p: {
  detail: MangaViewerDetail | null
  onCancel: () => void
}) {
  if (p.detail === null) {
    return <></>
  }
  return <MangaViewerFrame {...{ ...p, detail: p.detail }} />
}

const failureImage = (id: ItemID, failure: string | null): ViewerImage => ({
  id,
  failure,
  src: '',
  width: 0,
  height: 0,
})

const UI_HIDE_DELAY = 3000
const UI_HOVER_PADDING = 25

function MangaViewerFrame({ onCancel, detail }: Props) {
  const [loaded, setLoaded] = useState(false)
  const [scroll_number, setScrollNumber] = useState(0)
  const [images, setImages] = useState<ViewerImage[]>([])
  const [reader_settings, setReaderSettings] = useState<ReaderSettings>(() => {
    try {
      return loadReaderSettings(window.localStorage)
    } catch {
      return { ...DEFAULT_READER_SETTINGS }
    }
  })
  const {
    mode,
    single_page_mode,
  } = reader_settings
  const [offset_page_enabled, setOffsetPageEnabled] = useState(false)
  const [current_page_id, setCurrentPageId] = useState<ItemID | null>(null)
  const [viewport, setViewport] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  })
  const [ui_visible, setUiVisible] = useState(false)

  useEffect(() => {
    try {
      saveReaderSettings(window.localStorage, reader_settings)
    } catch {
      // localStorage 不可用时只在当前会话内保留设置
    }
  }, [reader_settings])

  const setMode = useCallback((next_mode: ReaderMode) => {
    setReaderSettings(prev => ({ ...prev, mode: next_mode }))
  }, [])

  const toggleSinglePageMode = useCallback(() => {
    setReaderSettings(prev => ({
      ...prev,
      single_page_mode: !prev.single_page_mode,
    }))
  }, [])

  const toggleOffsetPage = useCallback(() => {
    setOffsetPageEnabled(enabled => !enabled)
  }, [])

  const root_ref = useRef<HTMLDivElement>(null)
  const viewer_ref = useRef<HTMLDivElement>(null)
  const toolbar_ref = useRef<HTMLDivElement>(null)
  const page_refs = useRef<Map<ItemID, HTMLImageElement>>(new Map())
  const offset_table = useRef<Record<ItemID, number>>({})
  const manga_item_ref = useRef<Item | null>(null)
  const current_page_ref = useRef<ItemID | null>(null)
  const saved_page_ref = useRef<ItemID | null>(null)
  const pending_page_ref = useRef<ItemID | null>(null)
  const save_timer_ref = useRef<number | null>(null)
  const scroll_frame_ref = useRef<number | null>(null)
  const hide_ui_timer_ref = useRef<number | null>(null)
  const touch_start_ref = useRef<{ x: number, y: number } | null>(null)
  const preload_ref = useRef<Map<string, HTMLImageElement>>(new Map())
  const closing_ref = useRef(false)

  const fetchImages = useCallback(async function fetchImages(ids: ItemID[]) {
    const items = await requestAction('getItems', ids)
    const collected = await concurrentMap<Item, ViewerImage>(10, items, async (item) => {
      if (Array.isArray(item.original)) {
        alert('项目中含有多项目的item')
        onCancel()
        throw new Error('项目中含有多项目的item')
      }

      if (item.original === null) {
        return failureImage(item.id, '这个item的文件好像被删除了')
      }

      const { width, height } = item.attributes
      const attribute_has_dim = Boolean(width && height)

      if (attribute_has_dim) {
        return {
          id: item.id,
          failure: null,
          src: fileId2Url(item.original),
          width: Number(width),
          height: Number(height),
        }
      }

      const dim = await requestAction('imageDimession', item.original)
      if (!dim.width || !dim.height) {
        return failureImage(item.id, `图像尺寸有误(width=${dim.width})(height=${dim.height})`)
      }

      await requestAction('updateItem', {
        id: item.id,
        data: {
          attributes: {
            ...item.attributes,
            orientation: dim.orientation === undefined ? -1 : dim.orientation,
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
    }, 5000)
  }, [persistPage])

  const setCurrentPage = useCallback((page_id: ItemID, save: boolean) => {
    current_page_ref.current = page_id
    setCurrentPageId(page_id)
    if (save) {
      scheduleSave(page_id)
    }
  }, [scheduleSave])

  const findRightmostVisiblePage = useCallback((): HTMLImageElement | null => {
    const at_right_edge = document.elementsFromPoint(
      window.innerWidth - 1,
      window.innerHeight / 2,
    )
    const page_at_right_edge = at_right_edge.find(el => (
      el instanceof HTMLElement && el.classList.contains('manga-page')
    )) as HTMLImageElement | undefined
    if (page_at_right_edge !== undefined) {
      return page_at_right_edge
    }

    let rightmost_page: HTMLImageElement | null = null
    let rightmost_left = -Infinity
    for (const page of page_refs.current.values()) {
      const rect = page.getBoundingClientRect()
      if (rect.width <= 0 || rect.right <= 0 || rect.left >= window.innerWidth) {
        continue
      }
      if (rect.left > rightmost_left) {
        rightmost_left = rect.left
        rightmost_page = page
      }
    }
    return rightmost_page
  }, [])

  const updateCurrentPage = useCallback((force: boolean = false) => {
    const page = findRightmostVisiblePage()
    const raw_item_id = page?.dataset.itemId
    if (raw_item_id === undefined) {
      return
    }

    const numeric_item_id = Number(raw_item_id)
    if (!Number.isSafeInteger(numeric_item_id)) {
      return
    }

    const page_id = itemID(numeric_item_id)
    if (current_page_ref.current === page_id && !force) {
      return
    }
    setCurrentPage(page_id, true)
  }, [findRightmostVisiblePage, setCurrentPage])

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
      target_rect.right - (viewer_rect.left + viewer.clientWidth)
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

  const requestClose = useCallback(() => {
    if (closing_ref.current) {
      return
    }
    closing_ref.current = true
    flushSave()
    onCancel()
  }, [flushSave, onCancel])

  useEffect(() => {
    return () => {
      flushSave()
      if (scroll_frame_ref.current !== null) {
        window.cancelAnimationFrame(scroll_frame_ref.current)
        scroll_frame_ref.current = null
      }
    }
  }, [flushSave])

  useEffect(() => {
    requestAction('getItem', { item_id: detail.item_id }).then(item => {
      if (!Array.isArray(item.original)) {
        alert('这似乎并不是一个多项目的item')
        onCancel()
        return
      }

      const page_ids = item.original
      const resume_page = normalizeLastReadPosition(
        item.attributes[LAST_READ_POSITION_ATTRIBUTE],
        page_ids,
      )
      const start_page = resume_page ?? page_ids[0] ?? null

      manga_item_ref.current = item
      saved_page_ref.current = start_page
      current_page_ref.current = start_page
      setCurrentPageId(start_page)

      fetchImages(page_ids).then(() => {
        setLoaded(true)
      })
    })
  }, [detail.item_id, fetchImages, onCancel])

  useEffect(() => {
    function onResize() {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const refreshSrcTable = useCallback(() => {
    if (!loaded) {
      return {}
    }

    const tab: Record<ItemID, string> = {}
    const over = window.innerWidth * 2

    for (const image_id_str in offset_table.current) {
      const image_last_offset = offset_table.current[image_id_str]
      const idx = images.findIndex(i => i.id === itemID(Number(image_id_str)))
      if (idx === -1) {
        continue
      }

      const image_el_width = scaleHeight(
        window.innerHeight,
        images[idx].width,
        images[idx].height,
      )

      if (image_el_width < window.innerWidth) {
        if (
          (image_last_offset < 0) &&
          ((image_last_offset + image_el_width) >= (0 - over))
        ) {
          tab[image_id_str] = images[idx].src
        } else if (
          (image_last_offset >= 0) &&
          (image_last_offset < (window.innerWidth + over))
        ) {
          tab[image_id_str] = images[idx].src
        }
      } else {
        if (
          (image_last_offset < 0) &&
          ((image_last_offset + window.innerWidth) <= (image_el_width + over))
        ) {
          tab[image_id_str] = images[idx].src
        } else if (
          (image_last_offset >= 0) &&
          (image_last_offset < (window.innerWidth + over))
        ) {
          tab[image_id_str] = images[idx].src
        }
      }
    }

    return tab
  }, [images, loaded, scroll_number])

  const refresh_src_ref = useRef(refreshSrcTable)
  useEffect(() => {
    refresh_src_ref.current = refreshSrcTable
  }, [refreshSrcTable])

  const [src_table, setSrcTable] = useState<Record<ItemID, string>>({})

  useEffect(() => {
    if (loaded) {
      setSrcTable(refreshSrcTable())
    }
  }, [loaded, refreshSrcTable])

  useEffect(() => {
    if (!loaded || mode !== 'scroll') {
      return
    }

    const raf_id = window.requestAnimationFrame(() => {
      const page_id = current_page_ref.current
      if (page_id !== null) {
        scrollToPage(page_id)
      }
      setSrcTable(refresh_src_ref.current())
      updateCurrentPage(true)
    })

    return () => window.cancelAnimationFrame(raf_id)
  }, [loaded, mode, images.length, scrollToPage, updateCurrentPage])

  const reader_pages = useMemo(() => (
    images.map(image => ({
      width: image.width,
      height: image.height,
      failure: image.failure !== null,
    }))
  ), [images])

  const offset_page_index = useMemo(() => (
    findOffsetPageIndex(reader_pages)
  ), [reader_pages])

  const spreads = useMemo(() => (
    buildSpreads(
      reader_pages,
      viewport,
      offset_page_enabled ? offset_page_index : null,
      single_page_mode,
    )
  ), [reader_pages, viewport, offset_page_enabled, offset_page_index, single_page_mode])

  const current_page_index = useMemo(() => (
    images.findIndex(image => image.id === current_page_id)
  ), [images, current_page_id])

  const active_spread_index = getSpreadIndexForPage(spreads, current_page_index)
  const active_spread = spreads[active_spread_index >= 0 ? active_spread_index : 0]

  useEffect(() => {
    if (mode !== 'page') {
      preload_ref.current.clear()
      return
    }

    const next_preload = new Map<string, HTMLImageElement>()
    for (const index of getPreloadPageIndices(current_page_index, images.length)) {
      const image = images[index]
      if (image === undefined || image.failure !== null || image.src === '') {
        continue
      }

      const cached = preload_ref.current.get(image.src)
      if (cached !== undefined) {
        next_preload.set(image.src, cached)
      } else {
        const preload = new Image()
        preload.decoding = 'async'
        preload.src = image.src
        next_preload.set(image.src, preload)
      }
    }
    preload_ref.current = next_preload
  }, [current_page_index, images, mode])

  useEffect(() => {
    return () => {
      preload_ref.current.clear()
    }
  }, [])

  const turnPage = useCallback((delta: -1 | 1) => {
    if (images.length === 0) {
      return
    }

    if (mode === 'page') {
      if (active_spread_index < 0) {
        return
      }
      const target = spreads[active_spread_index + delta]
      if (target === undefined) {
        return
      }
      const target_page = images[target.start]
      if (target_page !== undefined) {
        setCurrentPage(target_page.id, true)
      }
      return
    }

    if (current_page_index < 0) {
      return
    }
    const target_page = images[current_page_index + delta]
    if (target_page === undefined) {
      return
    }
    setCurrentPage(target_page.id, true)
    window.requestAnimationFrame(() => scrollToPage(target_page.id))
  }, [
    active_spread_index,
    current_page_index,
    images,
    mode,
    scrollToPage,
    setCurrentPage,
    spreads,
  ])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (
        target instanceof HTMLElement && (
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable
        )
      ) {
        return
      }

      const delta = getKeyboardPageDelta(detail.direction, event.key)
      if (delta === 0) {
        return
      }
      event.preventDefault()
      turnPage(delta)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [detail.direction, turnPage])

  useEffect(() => {
    function onPointerMove(event: PointerEvent) {
      if (event.pointerType !== 'mouse') {
        return
      }

      setUiVisible(true)
      if (hide_ui_timer_ref.current !== null) {
        window.clearTimeout(hide_ui_timer_ref.current)
        hide_ui_timer_ref.current = null
      }

      const toolbar = toolbar_ref.current
      if (
        toolbar !== null &&
        isPointInExpandedRect(
          { x: event.clientX, y: event.clientY },
          toolbar.getBoundingClientRect(),
          UI_HOVER_PADDING,
        )
      ) {
        return
      }

      hide_ui_timer_ref.current = window.setTimeout(() => {
        hide_ui_timer_ref.current = null
        setUiVisible(false)
      }, UI_HIDE_DELAY)
    }

    window.addEventListener('pointermove', onPointerMove)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      if (hide_ui_timer_ref.current !== null) {
        window.clearTimeout(hide_ui_timer_ref.current)
        hide_ui_timer_ref.current = null
      }
    }
  }, [])

  function onRootPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch') {
      return
    }
    touch_start_ref.current = {
      x: event.clientX,
      y: event.clientY,
    }
  }

  function onRootPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const start = touch_start_ref.current
    touch_start_ref.current = null
    if (start === null || event.pointerType !== 'touch') {
      return
    }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      return
    }

    const zone = getPointerZone(event.clientX, window.innerWidth)
    if (zone === 'center') {
      if (hide_ui_timer_ref.current !== null) {
        window.clearTimeout(hide_ui_timer_ref.current)
        hide_ui_timer_ref.current = null
      }
      setUiVisible(visible => !visible)
      return
    }

    const delta = getPageTurnDelta(detail.direction, zone)
    if (delta !== 0) {
      turnPage(delta)
    }
  }

  function onRootPointerCancel() {
    touch_start_ref.current = null
  }

  return (
    <div
      className="manga-viewer"
      ref={root_ref}
      onPointerDown={onRootPointerDown}
      onPointerUp={onRootPointerUp}
      onPointerCancel={onRootPointerCancel}
    >
      <div className="manga-content-layer">
        {
          mode === 'scroll' ? (
            <ScrollContentLayer
              viewer_ref={viewer_ref}
              page_refs={page_refs}
              offset_table={offset_table}
              images={images}
              src_table={src_table}
              on_scroll={event => {
                setScrollNumber(event.currentTarget.scrollLeft)
                scheduleCurrentPageUpdate()
              }}
            />
          ) : (
            <PageContentLayer
              spread={active_spread}
              images={images}
              direction={detail.direction}
              on_turn_page={turnPage}
            />
          )
        }
      </div>

      <MangaUiLayout
        visible={ui_visible}
        toolbar_ref={toolbar_ref}
        mode={mode}
        current_page={current_page_index >= 0 ? current_page_index + 1 : 0}
        total_pages={images.length}
        offset_page_enabled={offset_page_enabled}
        offset_page_available={offset_page_index !== null}
        single_page_mode={single_page_mode}
        on_mode_change={setMode}
        on_toggle_single_page={toggleSinglePageMode}
        on_toggle_offset_page={toggleOffsetPage}
        on_exit={requestClose}
      />
    </div>
  )
}

function scaleHeight(scale_height: number, width: number, height: number) {
  if (height <= 0) {
    return 0
  }
  return scale_height * (width / height)
}
