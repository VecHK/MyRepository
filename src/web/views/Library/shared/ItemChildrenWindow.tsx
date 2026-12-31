import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

import { parseRawItems } from '../../../../shared/item'
import type { Item, ItemID, Item_raw } from '../../../../shared/item'
import { blobUrl, requestAction } from 'web/api/action'

import Button from '../../../components/Button'
import { getChildrenCount } from '../display'
import { GridBook } from '../views/GridView'
import type { LibraryItemActions, MenuPoint } from '../types'
import ItemDeleteConfirmPopover from './ItemDeleteConfirmPopover'
import { LibraryTagContext } from './LibraryTagContext'
import { useLibraryTagInfo as loadLibraryTagInfo } from './useLibraryTagInfo'
import { orderGalleryChildItems } from './gallery-items'
import {
  get_child_reorder_window_id,
  get_item_drag_id,
  has_item_drag_data,
  set_child_reorder_window_data,
  set_item_drag_data,
} from './item-drag'
import {
  insert_child_at_anchor,
  move_child_to_anchor,
  same_item_order,
} from './item-children-order'
import { notify_item_updated, subscribe_item_deletions, subscribe_item_updates } from './item-updates'
import { useChanges } from '../../../api/item-store'
import type { ItemChildrenWindowRecord } from './item-children-window-store'
import './ItemChildrenWindow.scss'

const VIEWPORT_MARGIN_PX = 8
const WINDOW_DRAG_BODY_CLASS = 'is-item-children-window-dragging'

type ChildActionKind = 'remove' | 'delete'

type PendingChildAction = {
  kind: ChildActionKind
  child: Item
  point: MenuPoint
  message: string
}

type LoadedParentTree = {
  parent_item: Item
  children: Item[]
}

const PARENT_ITEM_ACTIONS: LibraryItemActions = {
  onClickCover: () => {},
  onSelectOnly: () => {},
  onToggleSelect: () => {},
  onSelectMany: () => {},
  onOpenMenu: () => {},
  onCloseMenu: () => {},
  onRename: () => {},
  onSetupBookTexture: () => {},
  onOpenSetViewed: () => {},
  onViewRawData: () => {},
  onDelete: () => {},
  onDownloadTar: () => {},
  onOpenRelatedItems: () => {},
  onOpenGalleryItems: () => {},
  onBrowseChildren: () => {},
  onToggleItemTag: () => {},
}

async function load_parent_tree(parent_id: ItemID): Promise<LoadedParentTree> {
  const parent_item: Item = await requestAction('getItem', {
    item_id: parent_id,
  })
  const child_ids = parent_item.children
  if (child_ids.length === 0) {
    return { parent_item, children: [] }
  }
  const raw_children = await requestAction('getItems', child_ids)
  return {
    parent_item,
    children: orderGalleryChildItems(
      child_ids,
      parseRawItems(raw_children as unknown as Item_raw[]),
    ),
  }
}

function get_child_remove_message(child: Item): string {
  return `你确定要移出「${child.title}」吗？移出不会删除这个 Item。`
}

function get_child_delete_message(child: Item): string {
  return getChildrenCount(child) > 0
    ? `你确定要删除「${child.title}」吗？这个 item 含有子项目，删除会同时删除所有子项目。`
    : `你确定要删除「${child.title}」吗？`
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
  let current_id = parent_item.parent_id
  const seen = new Set<ItemID>()
  while (current_id !== null && !seen.has(current_id)) {
    if (current_id === candidate_id) {
      return true
    }
    seen.add(current_id)
    const current: Item = await requestAction('getItem', { item_id: current_id })
    current_id = current.parent_id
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
  const saving_ref = useRef(false)
  const children_list_ref = useRef<HTMLOListElement>(null)
  const child_pointer_down_target_ref = useRef<EventTarget | null>(null)
  const [window_position, setWindowPosition] = useState<{ left: number; top: number } | null>(null)
  const [is_dragging, setIsDragging] = useState(false)
  const [parent_item, setParentItem] = useState<Item | null>(null)
  const [children, setChildren] = useState<Item[] | null>(null)
  const [load_error, setLoadError] = useState<string | null>(null)
  const [reload_key, setReloadKey] = useState(0)
  const [is_drop_hover, setIsDropHover] = useState(false)
  const [is_saving, setIsSaving] = useState(false)
  const [dragging_child_id, setDraggingChildId] = useState<ItemID | null>(null)
  const [insert_anchor_id, setInsertAnchorId] = useState<ItemID | null | undefined>(undefined)
  const [pending_child_action, setPendingChildAction] = useState<PendingChildAction | null>(null)
  const [notice, setNotice] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const library_tag_info = loadLibraryTagInfo()

  function compute_insert_anchor(client_y: number): ItemID | null {
    const list = children_list_ref.current
    if (list === null) {
      return null
    }
    for (const row of Array.from(list.querySelectorAll<HTMLElement>('.item-children-row[data-child-item-id]'))) {
      const rect = row.getBoundingClientRect()
      if (client_y < rect.top + rect.height / 2) {
        const id = Number(row.dataset.childItemId)
        if (Number.isSafeInteger(id) && id > 0) {
          return id as ItemID
        }
      }
    }
    return null
  }

  function apply_loaded_tree(loaded: LoadedParentTree) {
    load_sequence_ref.current += 1
    setParentItem(loaded.parent_item)
    setChildren(loaded.children)
    setLoadError(null)
  }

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
      setInsertAnchorId(undefined)
      setDraggingChildId(null)
    }
    window.addEventListener('dragend', clear_drop_hover)
    return () => window.removeEventListener('dragend', clear_drop_hover)
  }, [])

  const relations = useChanges('relations')
  useEffect(() => subscribe_item_deletions(ids => {
    if (ids.includes(window_record.item_id)) on_close()
  }), [on_close, window_record.item_id])
  useEffect(() => subscribe_item_updates(item => {
    if (item.id === window_record.item_id) setParentItem(item)
    if (item.parent_id === window_record.item_id) {
      setChildren(rows => rows?.map(row => row.id === item.id ? item : row) ?? null)
    }
  }), [window_record.item_id])
  useEffect(() => {
    let active = true
    const load_sequence = load_sequence_ref.current + 1
    load_sequence_ref.current = load_sequence
    const is_current = () => active && load_sequence_ref.current === load_sequence

    setLoadError(null)

    async function load() {
      try {
        const loaded = await load_parent_tree(window_record.item_id)
        if (!is_current()) {
          return
        }
        setParentItem(loaded.parent_item)
        setChildren(loaded.children)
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
  }, [reload_key, relations, window_record.item_id])

  async function add_child(child_id: ItemID, anchor_id: ItemID | null) {
    if (saving_ref.current) {
      return
    }
    saving_ref.current = true
    setIsSaving(true)
    setNotice(null)
    try {
      const parent: Item = await requestAction('getItem', {
        item_id: window_record.item_id,
      })
      const original: ItemID[] = parent.children
      if (child_id === parent.id) {
        setNotice({ kind: 'error', text: '不能把 Item 添加到它自己里' })
        return
      }
      const dragged_item: Item = await requestAction('getItem', {
        item_id: child_id,
      })
      if (dragged_item.parent_id !== null) {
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
      const latest_parent: Item = await requestAction('getItem', {
        item_id: parent.id,
      })
      const latest_original: ItemID[] = latest_parent.children
      if (latest_original.includes(child_id)) {
        setNotice({ kind: 'error', text: '这个 Item 已经在子Item里了' })
        return
      }
      await requestAction('updateItem', {
        id: parent.id,
        data: {
          children: insert_child_at_anchor(latest_original, child_id, anchor_id),
        },
      })
      const loaded = await load_parent_tree(parent.id)
      apply_loaded_tree(loaded)
      setNotice({ kind: 'success', text: `已添加「${dragged_item.title}」` })
    } catch (error) {
      console.error('添加子Item失败', error)
      setNotice({ kind: 'error', text: '添加失败' })
    } finally {
      saving_ref.current = false
      setIsSaving(false)
    }
  }

  async function reorder_child(child_id: ItemID, anchor_id: ItemID | null) {
    if (saving_ref.current) {
      return
    }
    saving_ref.current = true
    setIsSaving(true)
    setNotice(null)
    try {
      const parent: Item = await requestAction('getItem', {
        item_id: window_record.item_id,
      })
      const original: ItemID[] = parent.children
      if (!original.includes(child_id)) {
        setNotice({ kind: 'error', text: '这个子Item已不在列表中' })
        return
      }
      const next_original = move_child_to_anchor(original, child_id, anchor_id)
      if (same_item_order(original, next_original)) {
        return
      }
      await requestAction('updateItem', {
        id: parent.id,
        data: { children: next_original },
      })
      const loaded = await load_parent_tree(parent.id)
      apply_loaded_tree(loaded)
      setNotice({ kind: 'success', text: '已调整顺序' })
    } catch (error) {
      console.error('调整子Item顺序失败', error)
      setNotice({ kind: 'error', text: '调整顺序失败' })
    } finally {
      saving_ref.current = false
      setIsSaving(false)
    }
  }

  async function remove_child(child: Item) {
    if (saving_ref.current) {
      return
    }
    saving_ref.current = true
    setIsSaving(true)
    setNotice(null)
    try {
      const parent: Item = await requestAction('getItem', {
        item_id: window_record.item_id,
      })
      const original: ItemID[] = parent.children
      if (!original.includes(child.id)) {
        setNotice({ kind: 'error', text: '这个子Item已不在列表中' })
        return
      }
      await requestAction('updateItem', {
        id: parent.id,
        data: { children: original.filter(id => id !== child.id) },
      })
      const loaded = await load_parent_tree(parent.id)
      apply_loaded_tree(loaded)
      try {
        const detached_child: Item = await requestAction('getItem', {
          item_id: child.id,
        })
        notify_item_updated(detached_child)
      } catch (error) {
        console.error('刷新移出子Item失败', error)
      }
      setNotice({ kind: 'success', text: `已移出「${child.title}」` })
    } catch (error) {
      console.error('移出子Item失败', error)
      setNotice({ kind: 'error', text: '移出失败' })
    } finally {
      saving_ref.current = false
      setIsSaving(false)
    }
  }

  async function delete_child(child: Item) {
    if (saving_ref.current) {
      return
    }
    saving_ref.current = true
    setIsSaving(true)
    setNotice(null)
    try {
      const parent: Item = await requestAction('getItem', {
        item_id: window_record.item_id,
      })
      const original: ItemID[] = parent.children
      if (!original.includes(child.id)) {
        setNotice({ kind: 'error', text: '这个子Item已不在列表中' })
        return
      }
      await requestAction('updateItem', {
        id: parent.id,
        data: { children: original.filter(id => id !== child.id) },
      })
      try {
        await requestAction('deleteItemRecursive', child.id)
        const loaded = await load_parent_tree(parent.id)
        apply_loaded_tree(loaded)
      } catch (error) {
        console.error('删除子Item失败', error)
        try {
          const loaded = await load_parent_tree(parent.id)
          apply_loaded_tree(loaded)
          notify_item_updated(loaded.parent_item)
        } catch (reload_error) {
          console.error('刷新删除后的子Item列表失败', reload_error)
        }
        setNotice({
          kind: 'error',
          text: '删除 Item 失败，已从子项目列表移出',
        })
        return
      }
      setNotice({ kind: 'success', text: `已删除「${child.title}」` })
    } catch (error) {
      console.error('删除子Item失败', error)
      setNotice({ kind: 'error', text: '删除失败' })
    } finally {
      saving_ref.current = false
      setIsSaving(false)
    }
  }

  function open_child_action(
    kind: ChildActionKind,
    child: Item,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) {
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const point = event.detail === 0
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: event.clientX, y: event.clientY }
    setPendingChildAction({
      kind,
      child,
      point,
      message: kind === 'delete'
        ? get_child_delete_message(child)
        : get_child_remove_message(child),
    })
  }

  function on_child_drag_start(
    event: ReactDragEvent<HTMLLIElement>,
    child: Item,
  ) {
    const pointer_down_target = child_pointer_down_target_ref.current
    if (
      saving_ref.current
      || (
        pointer_down_target instanceof Element
        && pointer_down_target.closest('button') !== null
      )
    ) {
      event.preventDefault()
      return
    }
    set_item_drag_data(event.dataTransfer, child)
    event.dataTransfer.effectAllowed = 'copyMove'
    set_child_reorder_window_data(event.dataTransfer, window_record.id)
    setDraggingChildId(child.id)
    setNotice(null)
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
    setInsertAnchorId(compute_insert_anchor(event.clientY))
  }

  function on_drag_over(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    const is_reordering = (
      get_child_reorder_window_id(event.dataTransfer) === window_record.id
    )
    event.dataTransfer.dropEffect = is_reordering ? 'move' : 'copy'
    setIsDropHover(true)
    setInsertAnchorId(compute_insert_anchor(event.clientY))
  }

  function on_drag_leave(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    drag_depth_ref.current = Math.max(0, drag_depth_ref.current - 1)
    if (drag_depth_ref.current === 0) {
      setIsDropHover(false)
      setInsertAnchorId(undefined)
    }
  }

  function on_drop(event: ReactDragEvent<HTMLDivElement>) {
    if (!has_item_drag_data(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const anchor_id = compute_insert_anchor(event.clientY)
    drag_depth_ref.current = 0
    setIsDropHover(false)
    setInsertAnchorId(undefined)
    setDraggingChildId(null)
    const child_id = get_item_drag_id(event.dataTransfer)
    if (child_id === null) {
      return
    }
    if (get_child_reorder_window_id(event.dataTransfer) === window_record.id) {
      void reorder_child(child_id, anchor_id)
    } else {
      void add_child(child_id, anchor_id)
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
      aria-busy={is_saving}
      tabIndex={-1}
      style={style}
      onDragEnter={on_drag_enter}
      onDragOver={on_drag_over}
      onDragLeave={on_drag_leave}
      onDrop={on_drop}
      onKeyDown={event => {
        if (event.key !== 'Escape' || pending_child_action !== null) {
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
                    menu_anchor={null}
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
                  <Button
                    color-theme="normal"
                    showShadow={false}
                    className="item-children-retry"
                    onClick={() => setReloadKey(key => key + 1)}
                  >重试</Button>
                </div>
              )
              : children !== null && children.length === 0
                ? (
                  <div
                    className={`item-children-message ${insert_anchor_id === null ? 'is-empty-drop-target' : ''}`}
                  >{insert_anchor_id === null ? '松开以添加子Item' : '没有子Item'}</div>
                )
                : children !== null && (
                  <ol
                    ref={children_list_ref}
                    className={`item-children-list ${insert_anchor_id === null ? 'is-insert-end' : ''}`}
                    aria-label="子Item列表"
                  >
                    {children.map((child, index) => {
                      const children_count = getChildrenCount(child)
                      const row_class = [
                        'item-children-row',
                        dragging_child_id === child.id ? 'is-dragging-child' : '',
                        insert_anchor_id === child.id ? 'is-insert-before' : '',
                      ].filter(Boolean).join(' ')
                      return (
                        <li
                          className={row_class}
                          key={child.id}
                          data-child-item-id={child.id}
                          draggable={!is_saving}
                          onPointerDown={event => {
                            child_pointer_down_target_ref.current = event.target
                          }}
                          onPointerUp={() => {
                            child_pointer_down_target_ref.current = null
                          }}
                          onDragStart={event => on_child_drag_start(event, child)}
                        >
                          <span className="item-children-index">{index + 1}</span>
                          {child.cover !== null
                            ? (
                              <img
                                className="item-children-cover"
                                src={blobUrl(child.cover.blob_id)}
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
                          <div className="item-children-actions">
                            <button
                              type="button"
                              className="item-children-action"
                              aria-label={`移出「${child.title}」`}
                              disabled={is_saving}
                              onClick={event => open_child_action('remove', child, event)}
                            >移出</button>
                            <button
                              type="button"
                              className="item-children-action is-danger"
                              aria-label={`删除「${child.title}」`}
                              disabled={is_saving}
                              onClick={event => open_child_action('delete', child, event)}
                            >删除</button>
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

      {pending_child_action !== null && (
        <ItemDeleteConfirmPopover
          point={pending_child_action.point}
          message={pending_child_action.message}
          action_label={pending_child_action.kind === 'delete' ? '删除' : '移出'}
          on_cancel={() => setPendingChildAction(null)}
          on_confirm={() => {
            const action = pending_child_action
            setPendingChildAction(null)
            if (action.kind === 'delete') {
              void delete_child(action.child)
            } else {
              void remove_child(action.child)
            }
          }}
        />
      )}
    </div>,
    document.body,
  )
}
