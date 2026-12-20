import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

import { parseRawItems } from 'server/core/Item'
import type { Item, ItemID, Item_raw } from 'server/core/Item'
import { fileId2Url, requestAction } from 'web/api/action'

import { getChildrenCount } from '../display'
import { GridBook } from '../views/GridView'
import type { LibraryItemActions } from '../types'
import { LibraryTagContext } from './LibraryTagContext'
import { useLibraryTagInfo as loadLibraryTagInfo } from './useLibraryTagInfo'
import { orderGalleryChildItems } from './gallery-items'
import { get_item_drag_id, has_item_drag_data } from './item-drag'
import { notify_item_updated } from './item-updates'
import type { ItemChildrenWindowRecord } from './item-children-window-store'
import './ItemChildrenWindow.scss'

const VIEWPORT_MARGIN_PX = 8
const WINDOW_DRAG_BODY_CLASS = 'is-item-children-window-dragging'

const PARENT_ITEM_ACTIONS: LibraryItemActions = {
  onClickCover: () => {},
  onSelectOnly: () => {},
  onToggleSelect: () => {},
  onOpenMenu: () => {},
  onCloseMenu: () => {},
  onRename: () => {},
  onSetupBookTexture: () => {},
  onMarkReaded: () => {},
  onRebuildThumb: () => {},
  onViewRawData: () => {},
  onDelete: () => {},
  onDownloadTar: () => {},
  onOpenRelatedItems: () => {},
  onOpenGalleryItems: () => {},
  onBrowseChildren: () => {},
  onToggleItemTag: () => {},
}

function clamp_window_position(
  window_node: HTMLElement,
  left: number,
  top: number,
): { left: number; top: number } {
  const rect = window_node.getBoundingClientRect()
  const max_left = Math.max(
    VIEWPORT_MARGIN_PX,
    window.innerWidth - VIEWPORT_MARGIN_PX - rect.width,
  )
  const max_top = Math.max(
    VIEWPORT_MARGIN_PX,
    window.innerHeight - VIEWPORT_MARGIN_PX - rect.height,
  )
  return {
    left: Math.min(Math.max(VIEWPORT_MARGIN_PX, left), max_left),
    top: Math.min(Math.max(VIEWPORT_MARGIN_PX, top), max_top),
  }
}

async function would_create_child_cycle(
  parent_item: Item,
  candidate_id: ItemID,
): Promise<boolean> {
  let current_id = parent_item.parent
  const seen = new Set<ItemID>()
  while (current_id !== null && !seen.has(current_id)) {
    if (current_id === candidate_id) {
      return true
    }
    seen.add(current_id)
    const current: Item = await requestAction('getItem', { item_id: current_id })
    current_id = current.parent
  }
  return false
}

export default function ItemChildrenWindow({
  window_record,
  on_close,
}: {
  window_record: ItemChildrenWindowRecord
  on_close: () => void
}) {
  const title_id = useId()
  const window_ref = useRef<HTMLDivElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const window_drag_ref = useRef<{
    pointer_id: number
    start_x: number
    start_y: number
    start_left: number
    start_top: number
  } | null>(null)
  const drag_depth_ref = useRef(0)
  const load_sequence_ref = useRef(0)
  const adding_ref = useRef(false)
  const [window_position, setWindowPosition] = useState<{ left: number; top: number } | null>(null)
  const [is_dragging, setIsDragging] = useState(false)
  const [parent_item, setParentItem] = useState<Item | null>(null)
  const [children, setChildren] = useState<Item[] | null>(null)
  const [load_error, setLoadError] = useState<string | null>(null)
  const [reload_key, setReloadKey] = useState(0)
  const [is_drop_hover, setIsDropHover] = useState(false)
  const [is_adding, setIsAdding] = useState(false)
  const [notice, setNotice] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const library_tag_info = loadLibraryTagInfo()

  useEffect(() => {
    previous_focus_ref.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    const timer = window.setTimeout(() => {
      window_ref.current?.focus({ preventScroll: true })
    }, 0)
    return () => {
      window.clearTimeout(timer)
      const previous = previous_focus_ref.current
      if (previous !== null && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    if (!is_dragging) {
      return
    }
    document.body.classList.add(WINDOW_DRAG_BODY_CLASS)
    return () => document.body.classList.remove(WINDOW_DRAG_BODY_CLASS)
  }, [is_dragging])

  useEffect(() => {
    function clear_drop_hover() {
      drag_depth_ref.current = 0
      setIsDropHover(false)
    }
    window.addEventListener('dragend', clear_drop_hover)
    return () => window.removeEventListener('dragend', clear_drop_hover)
  }, [])

  useEffect(() => {
    let active = true
    const load_sequence = load_sequence_ref.current + 1
    load_sequence_ref.current = load_sequence
    const is_current = () => active && load_sequence_ref.current === load_sequence

    setParentItem(null)
    setChildren(null)
    setLoadError(null)
    setNotice(null)

    async function load() {
      try {
        const parent = await requestAction('getItem', {
          item_id: window_record.item_id,
        })
        if (!is_current()) {
          return
        }
        setParentItem(parent)
        const child_ids = Array.isArray(parent.original) ? parent.original : []
        if (child_ids.length === 0) {
          setChildren([])
          return
        }
        const raw_children = await requestAction('getItems', child_ids)
        if (!is_current()) {
          return
        }
        setChildren(orderGalleryChildItems(
          child_ids,
          parseRawItems(raw_children as unknown as Item_raw[]),
        ))
      } catch (error) {
        console.error('加载子Item失败', error)
        if (is_current()) {
          setLoadError('加载子Item失败')
        }
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [reload_key, window_record.item_id])

  async function add_child(child_id: ItemID) {
    if (adding_ref.current) {
      return
    }
    adding_ref.current = true
    setIsAdding(true)
    setNotice(null)
    try {
      const parent = await requestAction('getItem', {
        item_id: window_record.item_id,
      })
      const original = Array.isArray(parent.original) ? parent.original : []
      if (child_id === parent.id) {
        setNotice({ kind: 'error', text: '不能把 Item 添加到它自己里' })
        return
      }
      const dragged_item: Item = await requestAction('getItem', {
        item_id: child_id,
      })
      if (dragged_item.parent !== null) {
        setNotice({ kind: 'error', text: '不能接收此Item，因为它有父项' })
        return
      }
      if (original.includes(child_id)) {
        setNotice({ kind: 'error', text: '这个 Item 已经在子Item里了' })
        return
      }
      if (await would_create_child_cycle(parent, child_id)) {
        setNotice({ kind: 'error', text: '不能添加它的父级 Item，这会形成循环' })
        return
      }
      await requestAction('updateItem', {
        id: parent.id,
        data: { original: [...original, child_id] },
      })
      const fresh_parent: Item = await requestAction('getItem', {
        item_id: parent.id,
      })
      const child_ids = Array.isArray(fresh_parent.original)
        ? fresh_parent.original
        : []
      const raw_children = await requestAction('getItems', child_ids)
      load_sequence_ref.current += 1
      setParentItem(fresh_parent)
      setChildren(orderGalleryChildItems(
        child_ids,
        parseRawItems(raw_children as unknown as Item_raw[]),
      ))
      notify_item_updated(fresh_parent)
      setNotice({ kind: 'success', text: `已添加「${dragged_item.title}」` })
    } catch (error) {
      console.error('添加子Item失败', error)
      setNotice({ kind: 'error', text: '添加失败' })
    } finally {
      adding_ref.current = false
      setIsAdding(false)
    }
  }

  function on_titlebar_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) {
      return
    }
    const target = event.target
    if (target instanceof Element && target.closest('button') !== null) {
      return
    }
    const window_node = window_ref.current
    if (window_node === null) {
      return
    }
    const rect = window_node.getBoundingClientRect()
    window_drag_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      start_y: event.clientY,
      start_left: rect.left,
      start_top: rect.top,
    }
    window_node.focus({ preventScroll: true })
    setIsDragging(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }

  function on_titlebar_pointer_move(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = window_drag_ref.current
    const window_node = window_ref.current
    if (
      drag === null
      || window_node === null
      || event.pointerId !== drag.pointer_id
    ) {
      return
    }
    const next = clamp_window_position(
      window_node,
      drag.start_left + event.clientX - drag.start_x,
      drag.start_top + event.clientY - drag.start_y,
    )
    setWindowPosition(current => (
      current !== null
      && current.left === next.left
      && current.top === next.top
        ? current
        : next
    ))
    event.preventDefault()
  }

  function end_window_drag(event?: ReactPointerEvent<HTMLDivElement>) {
    const drag = window_drag_ref.current
    if (
      drag === null
      || (event !== undefined && event.pointerId !== drag.pointer_id)
    ) {
      return
    }
    window_drag_ref.current = null
    setIsDragging(false)
    if (
      event !== undefined
      && window_ref.current?.hasPointerCapture?.(event.pointerId)
    ) {
      window_ref.current.releasePointerCapture(event.pointerId)
    }
  }

  function on_drag_enter(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    drag_depth_ref.current += 1
    setIsDropHover(true)
    setNotice(null)
  }

  function on_drag_over(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setIsDropHover(true)
  }

  function on_drag_leave(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    drag_depth_ref.current = Math.max(0, drag_depth_ref.current - 1)
    if (drag_depth_ref.current === 0) {
      setIsDropHover(false)
    }
  }

  function on_drop(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    drag_depth_ref.current = 0
    setIsDropHover(false)
    const child_id = get_item_drag_id(event.dataTransfer)
    if (child_id !== null) {
      void add_child(child_id)
    }
  }

  const style: CSSProperties = window_position === null
    ? { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
    : { left: window_position.left, top: window_position.top }
  const window_class = [
    'item-children-window',
    window_position === null ? 'is-centered' : '',
    is_dragging ? 'is-dragging' : '',
    is_drop_hover ? 'is-drop-hover' : '',
  ].filter(Boolean).join(' ')

  return createPortal(
    <div
      ref={window_ref}
      className={window_class}
      role="dialog"
      aria-labelledby={title_id}
      aria-busy={is_adding}
      tabIndex={-1}
      style={style}
      onDragEnter={on_drag_enter}
      onDragOver={on_drag_over}
      onDragLeave={on_drag_leave}
      onDrop={on_drop}
      onKeyDown={event => {
        if (event.key !== 'Escape') {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        on_close()
      }}
    >
      <div
        className="item-children-titlebar"
        onPointerDown={on_titlebar_pointer_down}
        onPointerMove={on_titlebar_pointer_move}
        onPointerUp={end_window_drag}
        onPointerCancel={end_window_drag}
        onLostPointerCapture={end_window_drag}
      >
        <button
          type="button"
          className="item-children-close"
          aria-label="关闭浏览子Item窗口"
          title="关闭"
          onClick={on_close}
        >
          <span aria-hidden="true">×</span>
        </button>
        <div className="item-children-heading">
          <h2 id={title_id}>浏览子Item</h2>
        </div>
      </div>

      <div className="item-children-body">
        <section className="item-children-parent-section" aria-label="父项">
          <div className="item-children-section-label">父项：</div>
          {parent_item !== null
            ? (
              <div className="item-children-parent-grid">
                <LibraryTagContext.Provider value={library_tag_info}>
                  <GridBook
                    item={parent_item}
                    quick_tags={window_record.quick_tags}
                    selected={false}
                    multi_select={false}
                    menu_open={false}
                    menu_point={null}
                    actions={PARENT_ITEM_ACTIONS}
                    omit_item_id_data
                  />
                </LibraryTagContext.Provider>
              </div>
            )
            : (
              <div className="item-children-parent-loading">
                {load_error === null ? '加载中…' : '加载失败'}
              </div>
            )}
        </section>
        <section className="item-children-children-section" aria-label="子项目">
          <div className="item-children-section-label">子项目：</div>
          {children === null && load_error === null
            ? <div className="item-children-message">加载中…</div>
            : load_error !== null
              ? (
                <div className="item-children-message is-error" role="alert">
                  <span>{load_error}</span>
                  <button
                    type="button"
                    className="item-children-retry"
                    onClick={() => setReloadKey(key => key + 1)}
                  >重试</button>
                </div>
              )
              : children !== null && children.length === 0
                ? <div className="item-children-message">没有子Item</div>
                : children !== null && (
                  <ol className="item-children-list" aria-label="子Item列表">
                    {children.map((child, index) => {
                      const children_count = getChildrenCount(child)
                      return (
                        <li className="item-children-row" key={child.id}>
                          <span className="item-children-index">{index + 1}</span>
                          {child.cover !== null
                            ? (
                              <img
                                className="item-children-cover"
                                src={fileId2Url(child.cover)}
                                alt=""
                                loading="lazy"
                                decoding="async"
                              />
                            )
                            : <div className="item-children-cover is-placeholder" aria-hidden="true" />}
                          <div className="item-children-info">
                            <div className="item-children-title" title={child.title}>
                              {child.title}
                            </div>
                            <div className="item-children-meta">
                              <span>ID {child.id}</span>
                              {children_count > 0 && (
                                <span>{children_count} 个子Item</span>
                              )}
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ol>
                )}
        </section>
      </div>

      {notice !== null && (
        <div
          className={`item-children-notice is-${notice.kind}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
        >{notice.text}</div>
      )}

      {is_drop_hover && (
        <div className="item-children-drop-overlay" aria-hidden="true">
          {is_adding ? '正在添加…' : '松开以添加子Item'}
        </div>
      )}
    </div>,
    document.body,
  )
}
