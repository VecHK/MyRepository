import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import { itemID } from '../../../shared/item'
import type { Item, ItemID } from '../../../shared/item'
import { blobUrl, requestAction } from 'web/api/action'
import { appAlert } from 'web/components/WindowDialog'
import { concurrentMap } from 'vait/legacy'

import {
  getPageDirection,
  withPageDirection,
  type PageDirection,
} from 'web/utils/page-direction'
import { LAST_READ_POSITION_ATTRIBUTE, normalizeLastReadPosition } from './last-read'
import ScrollContentLayer from './ScrollContentLayer'
import PageDirectionPrompt from './PageDirectionPrompt'
import PageContentLayer from './PageContentLayer'
import ReaderColorFilters from './ReaderColorFilters'
import { detectColorPage } from './color-page'
import type { PageTurnEffect } from './page-turn'
import { usePageTurn } from './usePageTurn'
import {
  getReaderBackgroundColor,
  type InkColorTheme,
  type PageBackgroundTheme,
} from './reader-color'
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
import {
  getEdgeProbeX,
  getScrollAlignmentDelta,
  pickEdgePage,
} from './scroll-layout'
import './style.scss'

export type MangaViewerDetail = {
  item_id: ItemID
}

type Props = {
  detail: MangaViewerDetail
  onCancel: () => void
  onItemUpdated?: (item: Item) => void
}

export default function MangaViewer(p: {
  detail: MangaViewerDetail | null
  onCancel: () => void
  onItemUpdated?: (item: Item) => void
}) {
  if (p.detail === null) {
    return <></>
  }
  return <MangaViewerFrame key={p.detail.item_id} {...{ ...p, detail: p.detail }} />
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
const PAGE_IMAGE_FETCH_CONCURRENCY = 10
const READ_POSITION_SAVE_DELAY_MS = 5000
const TOUCH_TAP_MOVE_TOLERANCE_PX = 10

function MangaViewerFrame({ onCancel: closeViewer, detail, onItemUpdated }: Props) {
  // Frame supplies an inline callback. Updating a book must not restart the reader.
  const closeRef = useRef(closeViewer)
  useEffect(() => { closeRef.current = closeViewer }, [closeViewer])
  const onCancel = useCallback(() => closeRef.current(), [])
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
    page_background,
    ink_color,
    page_turn_effect,
  } = reader_settings
  const [offset_page_enabled, setOffsetPageEnabled] = useState(false)
  const [current_page_id, setCurrentPageId] = useState<ItemID | null>(null)
  const [viewport, setViewport] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  })
  const [ui_visible, setUiVisible] = useState(false)
  const [page_direction, setPageDirection] = useState<PageDirection | null>(null)
  const [direction_prompt_visible, setDirectionPromptVisible] = useState(false)
  const [direction_saving, setDirectionSaving] = useState(false)
  const [direction_error, setDirectionError] = useState<unknown>(null)
  const [mono_pages, setMonoPages] = useState<Set<ItemID>>(() => new Set())
  const direction_saving_ref = useRef(false)
  const analyzed_pages_ref = useRef<Map<ItemID, boolean>>(new Map())
  const motionQuery = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)'), [])
  const [reducedMotion, setReducedMotion] = useState(!!motionQuery?.matches)
  useEffect(() => {
    const update = () => setReducedMotion(!!motionQuery?.matches)
    motionQuery?.addEventListener('change', update)
    return () => motionQuery?.removeEventListener('change', update)
  }, [motionQuery])

  const direction = page_direction ?? 'rtl'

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

  const setPageBackground = useCallback((next: PageBackgroundTheme) => {
    setReaderSettings(prev => ({ ...prev, page_background: next }))
  }, [])

  const setInkColor = useCallback((next: InkColorTheme) => {
    setReaderSettings(prev => ({ ...prev, ink_color: next }))
  }, [])

  const setPageTurnEffect = useCallback((next: PageTurnEffect) => {
    setReaderSettings(prev => ({ ...prev, page_turn_effect: next }))
  }, [])

  const isMonoPage = useCallback((item_id: ItemID): boolean => (
    mono_pages.has(item_id)
  ), [mono_pages])

  const analyzePageColor = useCallback((
    item_id: ItemID,
    image: HTMLImageElement,
  ) => {
    if (analyzed_pages_ref.current.has(item_id)) {
      return
    }
    const is_color = detectColorPage(image)
    analyzed_pages_ref.current.set(item_id, is_color)
    if (!is_color) {
      setMonoPages(prev => {
        const next = new Set(prev)
        next.add(item_id)
        return next
      })
    }
  }, [])

  const savePageDirection = useCallback(async (next: PageDirection): Promise<boolean> => {
    const item = manga_item_ref.current
    if (item === null || item.role === 'tag' || direction_saving_ref.current) {
      return false
    }

    direction_saving_ref.current = true
    setDirectionSaving(true)
    setDirectionError(null)
    setPageDirection(next)

    const attributes = withPageDirection(item.attributes, next)
    const position = current_page_ref.current
    if (position !== null) attributes[LAST_READ_POSITION_ATTRIBUTE] = position
    try {
      await requestAction('updateItem', {
        id: item.id,
        data: { attributes },
      }, item)
      const updated = { ...item, attributes }
      manga_item_ref.current = updated
      if (position === current_page_ref.current) saved_page_ref.current = position
      onItemUpdated?.(updated)
      return true
    } catch (error) {
      setPageDirection(getPageDirection(item))
      setDirectionError(error)
      return false
    } finally {
      direction_saving_ref.current = false
      setDirectionSaving(false)
    }
  }, [onItemUpdated])

  const changePageDirection = useCallback(async (next: PageDirection) => {
    const saved = await savePageDirection(next)
    if (!saved) {
      await appAlert('保存阅读方向失败')
    }
  }, [savePageDirection])

  const chooseInitialPageDirection = useCallback(async (next: PageDirection) => {
    const saved = await savePageDirection(next)
    if (saved) {
      setDirectionPromptVisible(false)
    }
  }, [savePageDirection])

  const root_ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root_ref.current?.focus({ preventScroll: true })
  }, [])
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

  const ensurePageColorAnalyzed = useCallback((page: ViewerImage) => {
    if (analyzed_pages_ref.current.has(page.id)) {
      return
    }
    const preload = preload_ref.current.get(page.src)
    if (
      preload !== undefined &&
      preload.complete &&
      preload.naturalWidth > 0
    ) {
      analyzePageColor(page.id, preload)
    }
  }, [analyzePageColor])

  const fetchImages = useCallback(async function fetchImages(ids: ItemID[]) {
    const items = await requestAction('getItems', ids)
    let alerted_nested_entity = false
    const collected = await concurrentMap<Item, ViewerImage>(PAGE_IMAGE_FETCH_CONCURRENCY, items, async (item) => {
      if (item.role === 'entity') {
        if (!alerted_nested_entity) {
          alerted_nested_entity = true
          void appAlert('项目中含有多项目的item')
          onCancel()
        }
        throw new Error('项目中含有多项目的item')
      }

      if (item.blob_id === null || item.blob === null) {
        return failureImage(item.id, '这个item的文件好像被删除了')
      }

      const { width, height } = item.blob
      if (width === null || height === null) {
        return failureImage(item.id, `图像尺寸有误(width=${width})(height=${height})`)
      }

      return {
        id: item.id,
        failure: null,
        src: blobUrl(item.blob_id),
        width,
        height,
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
    }, manga_item).catch(error => {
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
    }, READ_POSITION_SAVE_DELAY_MS)
  }, [persistPage])

  const setCurrentPage = useCallback((page_id: ItemID, save: boolean) => {
    current_page_ref.current = page_id
    setCurrentPageId(page_id)
    if (save) {
      scheduleSave(page_id)
    }
  }, [scheduleSave])

  const findVisibleEdgePage = useCallback((): HTMLImageElement | null => {
    const probe_x = getEdgeProbeX(direction, window.innerWidth)
    const at_edge = document.elementsFromPoint(
      probe_x,
      window.innerHeight / 2,
    )
    const page_at_edge = at_edge.find(el => (
      el instanceof HTMLElement && el.classList.contains('manga-page')
    )) as HTMLImageElement | undefined
    if (page_at_edge !== undefined) {
      return page_at_edge
    }

    const pages: Array<{
      page: HTMLImageElement
      left: number
      right: number
      width: number
    }> = []
    for (const page of page_refs.current.values()) {
      const rect = page.getBoundingClientRect()
      pages.push({
        page,
        left: rect.left,
        right: rect.right,
        width: rect.width,
      })
    }
    return pickEdgePage(pages, direction, window.innerWidth)?.page ?? null
  }, [direction])

  const updateCurrentPage = useCallback((force: boolean = false) => {
    const page = findVisibleEdgePage()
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
  }, [findVisibleEdgePage, setCurrentPage])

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

    viewer.scrollLeft += getScrollAlignmentDelta(
      direction,
      {
        left: viewer_rect.left,
        width: viewer.clientWidth,
      },
      {
        left: target_rect.left,
        right: target_rect.right,
      },
    )
  }, [direction])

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
    analyzed_pages_ref.current.clear()
    setMonoPages(new Set())
  }, [detail.item_id])

  useEffect(() => {
    let active = true
    requestAction('getItem', { item_id: detail.item_id }).then(item => {
      if (!active) {
        return
      }
      if (item.role !== 'entity') {
        void appAlert('这似乎并不是一个多项目的item')
        onCancel()
        return
      }

      const item_direction = getPageDirection(item)
      setPageDirection(item_direction)
      setDirectionPromptVisible(item_direction === null)

      const page_ids = item.children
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
        if (active) {
          setLoaded(true)
        }
      })
    })
    return () => {
      active = false
    }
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
  }, [images, loaded])

  const refresh_src_ref = useRef(refreshSrcTable)
  useEffect(() => {
    refresh_src_ref.current = refreshSrcTable
  }, [refreshSrcTable])

  const [src_table, setSrcTable] = useState<Record<ItemID, string>>({})

  useEffect(() => {
    if (loaded) {
      setSrcTable(refreshSrcTable())
    }
  }, [loaded, refreshSrcTable, scroll_number])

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
  }, [loaded, mode, images.length, direction, scrollToPage, updateCurrentPage])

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
        if (cached.complete && cached.naturalWidth > 0) {
          analyzePageColor(image.id, cached)
        }
      } else {
        const preload = new Image()
        preload.decoding = 'async'
        preload.onload = () => {
          analyzePageColor(image.id, preload)
        }
        preload.src = image.src
        if (preload.complete && preload.naturalWidth > 0) {
          analyzePageColor(image.id, preload)
        }
        next_preload.set(image.src, preload)
      }
    }
    preload_ref.current = next_preload
  }, [analyzePageColor, current_page_index, images, mode])

  useEffect(() => {
    return () => {
      preload_ref.current.clear()
    }
  }, [])

  function toggleUi() {
    if (hide_ui_timer_ref.current !== null) {
      window.clearTimeout(hide_ui_timer_ref.current)
      hide_ui_timer_ref.current = null
    }
    setUiVisible(visible => !visible)
  }

  const animated = !reducedMotion && page_turn_effect === 'flip-3d'
  const { visible: page_turn, active, pointer, controls, turnPage: turnSpread } = usePageTurn({
    enabled: mode === 'page' && !direction_prompt_visible,
    animated, direction, spreads, index: active_spread_index, images,
    toggleUi,
    commit: page => {
      ensurePageColorAnalyzed(page)
      setCurrentPage(page.id, true)
    },
  })

  const turnPage = useCallback((delta: -1 | 1, repeat = false) => {
    if (images.length === 0) {
      return
    }

    if (mode === 'page') {
      turnSpread(delta, repeat)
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
    turnSpread,
    current_page_index,
    images,
    mode,
    scrollToPage,
    setCurrentPage,
  ])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (direction_prompt_visible || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) {
        return
      }
      const delta = getKeyboardPageDelta(direction, event.key)
      if (delta === 0) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      turnPage(delta, event.repeat)
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [direction, direction_prompt_visible, turnPage])

  useEffect(() => {
    function onPointerMove(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || active.current || pointer.current) {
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
  }, [active, pointer])

  function onRootPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (mode !== 'scroll' || event.pointerType !== 'touch') {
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
    if (mode !== 'scroll' || start === null || event.pointerType !== 'touch') {
      return
    }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TOUCH_TAP_MOVE_TOLERANCE_PX) {
      return
    }

    const zone = getPointerZone(event.clientX, window.innerWidth)
    if (zone === 'center') {
      toggleUi()
      return
    }

    const delta = getPageTurnDelta(direction, zone)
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
      role="dialog"
      aria-modal="true"
      aria-label="漫画查看器"
      tabIndex={-1}
      style={{ backgroundColor: getReaderBackgroundColor(page_background) }}
      onChange={event => {
        if (event.target instanceof HTMLSelectElement) {
          event.currentTarget.focus({ preventScroll: true })
        }
      }}
      onPointerDown={onRootPointerDown}
      onPointerUp={onRootPointerUp}
      onPointerCancel={onRootPointerCancel}
    >
      <ReaderColorFilters />

      <div className="manga-content-layer">
        {
          mode === 'scroll' ? (
            <ScrollContentLayer
              viewer_ref={viewer_ref}
              page_refs={page_refs}
              offset_table={offset_table}
              images={images}
              src_table={src_table}
              direction={direction}
              page_background={page_background}
              ink_color={ink_color}
              is_mono_page={isMonoPage}
              on_page_load={analyzePageColor}
              on_scroll={event => {
                setScrollNumber(event.currentTarget.scrollLeft)
                scheduleCurrentPageUpdate()
              }}
            />
          ) : (
            <PageContentLayer
              spread={active_spread}
              page_turn={page_turn}
              images={images}
              direction={direction}
              page_background={page_background}
              ink_color={ink_color}
              is_mono_page={isMonoPage}
              on_page_load={analyzePageColor}
              viewport={viewport}
              animated={animated}
              preloads={preload_ref}
              controls={controls}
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
        direction={page_direction}
        direction_saving={direction_saving}
        page_background={page_background}
        ink_color={ink_color}
        page_turn_effect={page_turn_effect}
        on_mode_change={setMode}
        on_toggle_single_page={toggleSinglePageMode}
        on_toggle_offset_page={toggleOffsetPage}
        on_direction_change={next => {
          void changePageDirection(next)
        }}
        on_page_background_change={setPageBackground}
        on_ink_color_change={setInkColor}
        on_page_turn_effect_change={setPageTurnEffect}
        on_exit={requestClose}
      />

      {direction_prompt_visible && (
        <PageDirectionPrompt
          saving={direction_saving}
          error={direction_error}
          on_select={next => {
            void chooseInitialPageDirection(next)
          }}
          on_cancel={requestClose}
        />
      )}
    </div>
  )
}

function scaleHeight(scale_height: number, width: number, height: number) {
  if (height <= 0) {
    return 0
  }
  return scale_height * (width / height)
}
