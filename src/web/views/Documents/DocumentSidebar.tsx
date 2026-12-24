import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin,
  useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import type { DocumentNode, DocumentRole, ItemID } from '../../../shared/item'
import { requestAction } from '../../api/action'
import { appAlert } from '../../components/AppDialog'
import SidebarChevronIcon from '../../components/SidebarChevronIcon'
import ItemMenu from '../Library/ItemMenu'
import type { MenuPoint } from '../Library/types'
import ItemRenamePopover, { TextInputPopover } from '../Library/shared/ItemRenamePopover'
import ItemDeleteConfirmPopover from '../Library/shared/ItemDeleteConfirmPopover'
import { notify_item_updated } from '../Library/shared/item-updates'
import { failedDrafts } from './drafts'
import type { useDocuments } from './useDocuments'
import type { TreeIndex } from './tree'
import DocumentIcon from './DocumentIcon'
import './documents.scss'

type Popup =
  | { kind: 'menu' | 'rename', node: DocumentNode, point: MenuPoint }
  | { kind: 'delete', node: DocumentNode, point: MenuPoint, message: string }
  | { kind: 'create', parent_id: ItemID, point: MenuPoint }

function DropDirectory({ id, disabled, children, className }: {
  id: ItemID
  disabled: boolean
  children: ReactNode
  className?: string
}) {
  const { isOver, setNodeRef } = useDroppable({ id, disabled })
  return <div ref={setNodeRef} className={`${className ?? ''}${isOver ? ' drop-target' : ''}`}>{children}</div>
}

function DraggableRow({ node, tree, dragging, depth, selected, highlighted, openMenu, children }: {
  node: DocumentNode
  tree: TreeIndex
  dragging: ItemID | null
  depth: number
  selected: boolean
  highlighted: boolean
  openMenu(point: MenuPoint): void
  children: ReactNode
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: node.id })
  const row = (
    <div id={`document-node-${node.id}`} ref={setNodeRef} {...listeners}
      className={['query-view-row document-row', selected && 'active', highlighted && 'revealed',
        isDragging && 'dragging'].filter(Boolean).join(' ')}
      style={{ paddingLeft: Math.min(12 + depth * 15, 118) }}
      onPointerDown={event => {
        if (event.button === 2) {
          event.preventDefault()
          openMenu({ x: event.clientX, y: event.clientY })
        }
      }}
      onContextMenu={event => event.preventDefault()}>
      {children}
    </div>
  )
  if (node.role === 'doc') return row
  return <DropDirectory id={node.id} disabled={dragging === null || !tree.canMove(dragging, node.id)}>{row}</DropDirectory>
}

export default function DocumentSidebar({
  documents,
  activeId,
  collapsed = false,
  onCollapsedChange,
  expandedIds = [],
  onExpandedIdsChange,
  onOpen,
  onRename,
  onDelete,
}: {
  documents: ReturnType<typeof useDocuments>
  activeId: ItemID | null
  collapsed?: boolean
  onCollapsedChange?(collapsed: boolean): void
  expandedIds?: readonly ItemID[]
  onExpandedIdsChange?(updater: (current: readonly ItemID[]) => ItemID[]): void
  onOpen(id: ItemID): void
  onRename(node: DocumentNode, title: string): void
  onDelete(node: DocumentNode): void
}) {
  const { tree, location, error, reload, reveal } = documents
  const expanded = useMemo(() => new Set<ItemID>(expandedIds), [expandedIds])
  const [popup, setPopup] = useState<Popup | null>(null)
  const [dragging, setDragging] = useState<ItemID | null>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )
  const [highlight, setHighlight] = useState<ItemID | null>(null)
  const failed = useStore(failedDrafts)

  useEffect(() => {
    setHighlight(null)
    if (activeId !== null) reveal(activeId)
  }, [activeId, reveal])

  useEffect(() => {
    if (!tree || !location) return
    const path = tree.path(location.id)
    if (!path.length) return
    onExpandedIdsChange?.(current => {
      const next = new Set(current)
      let changed = false
      for (const node of path) {
        if (node.role === 'dir' && !next.has(node.id)) {
          next.add(node.id)
          changed = true
        }
      }
      return changed ? [...next] : [...current]
    })
    const frame = requestAnimationFrame(() => {
      document.getElementById(`document-node-${location.id}`)?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [location, onExpandedIdsChange, tree])

  useEffect(() => {
    if (!location) return
    setHighlight(location.id)
    const timer = window.setTimeout(() => setHighlight(null), 1500)
    return () => window.clearTimeout(timer)
  }, [location])

  async function create(parent_id: ItemID, role: DocumentRole, title: string) {
    setPopup(null)
    if (collapsed) onCollapsedChange?.(false)
    try {
      const item = await requestAction('addItem', { parent_id, role, title })
      notify_item_updated(item)
      if (role === 'doc') onOpen(item.id)
      else reveal(item.id)
    } catch {
      await appAlert(role === 'doc' ? '新建文档失败' : '新建目录失败')
    }
  }

  async function move({ active, over }: DragEndEvent) {
    setDragging(null)
    if (!over) return
    const item_id = active.id as ItemID
    const parent_id = over.id as ItemID
    if (!tree?.canMove(item_id, parent_id)) return
    try {
      const item = await requestAction('moveDocumentNode', { item_id, parent_id })
      notify_item_updated(item)
      reveal(item.id)
    } catch {
      await appAlert('移动失败，请检查目标目录')
      void reload()
    }
  }

  function toggle(node: DocumentNode) {
    if (node.role === 'doc') {
      onOpen(node.id)
      return
    }
    onExpandedIdsChange?.(current => {
      const next = new Set(current)
      if (next.has(node.id)) next.delete(node.id)
      else next.add(node.id)
      return [...next]
    })
  }

  function rows(parent: ItemID, depth: number): React.ReactNode {
    return tree?.children.get(parent)?.map(node => {
      const dir = node.role === 'dir'
      const open = dir && expanded.has(node.id)
      const active = node.id === activeId
      const openMenu = (point: MenuPoint) => setPopup({ kind: 'menu', node, point })
      return (
        <div key={node.id}>
          <DraggableRow node={node} tree={tree} depth={depth} selected={active}
            dragging={dragging} highlighted={highlight === node.id} openMenu={openMenu}>
            <button className="document-node" title={node.title} aria-expanded={dir ? open : undefined}
              aria-current={active ? 'page' : undefined} onClick={() => toggle(node)}>
              <span className="document-chevron" aria-hidden="true">
                {dir && <SidebarChevronIcon expanded={open} />}
              </span>
              <DocumentIcon role={node.role} open={open} />
              <span className="query-view-name">{node.title}</span>
              {failed.has(node.id) && <span className="draft-warning" title="草稿未保存">!</span>}
            </button>
            <button className="document-more" aria-label={`${node.title} 操作`} onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              openMenu({ x: rect.left, y: rect.bottom })
            }}>•••</button>
          </DraggableRow>
          {open && rows(node.id, depth + 1)}
        </div>
      )
    })
  }

  return (
    <section className="query-views document-tree" aria-label="文档目录">
      <DndContext sensors={sensors} collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDragging(active.id as ItemID)}
        onDragCancel={() => setDragging(null)} onDragEnd={move}>
      <DropDirectory className="query-views-header document-header" id={tree?.root_id ?? 0 as ItemID}
        disabled={!tree || !dragging || !tree.canMove(dragging, tree.root_id)}>
        <button
          type="button"
          className="query-views-section-toggle document-header-toggle"
          aria-expanded={!collapsed}
          onClick={() => {
            if (!collapsed) setPopup(null)
            onCollapsedChange?.(!collapsed)
          }}
        >
          <span className="query-views-section-chevron" aria-hidden="true">
            <SidebarChevronIcon expanded={!collapsed} />
          </span>
          <span>文档</span>
        </button>
        <button type="button" className="document-header-action" title="新建文档" aria-label="新建文档" disabled={!tree}
          onClick={() => {
            if (!tree) return
            if (collapsed) onCollapsedChange?.(false)
            void create(tree.root_id, 'doc', 'notitle')
          }}>
          <DocumentIcon role="doc" /><b>+</b>
        </button>
        <button type="button" className="document-header-action" title="新建目录" aria-label="新建目录" disabled={!tree} onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          if (tree) {
            if (collapsed) onCollapsedChange?.(false)
            setPopup({ kind: 'create', parent_id: tree.root_id, point: { x: rect.left, y: rect.bottom } })
          }
        }}><DocumentIcon role="dir" /><b>+</b></button>
      </DropDirectory>
      {!collapsed && error && <button className="query-view-add" onClick={() => void reload()}>目录读取失败，重试</button>}
      {!collapsed && tree && rows(tree.root_id, 0)}
      {createPortal(<DragOverlay dropAnimation={null}>
        {dragging && <div className="document-drag-preview">{tree?.nodes.get(dragging)?.title}</div>}
      </DragOverlay>, document.body)}
      </DndContext>
      {popup?.kind === 'menu' && <ItemMenu point={popup.point} item_id={popup.node.id}
        item_role={popup.node.role} item_title={popup.node.title} has_children={!!tree?.children.has(popup.node.id)}
        on_open={() => popup.node.role === 'dir' ? reveal(popup.node.id) : onOpen(popup.node.id)}
        on_close={() => setPopup(null)}
        on_new_document={popup.node.role === 'dir' ? () => void create(popup.node.id, 'doc', 'notitle') : undefined}
        on_new_directory={popup.node.role === 'dir' ? point => setPopup({ kind: 'create', parent_id: popup.node.id, point }) : undefined}
        on_rename={point => setPopup({ kind: 'rename', node: popup.node, point })}
        on_delete={(point, message) => setPopup({ kind: 'delete', node: popup.node, point, message })} />}
      {popup?.kind === 'create' && <TextInputPopover anchor={{ kind: 'point', point: popup.point }} preferred_side="bottom"
        placeholder="请输入目录名称" dialog_label="新建目录" input_label="目录名称"
        confirm_label="确认新建目录" cancel_label="取消新建目录" on_cancel={() => setPopup(null)}
        on_submit={title => void create(popup.parent_id, 'dir', title)} />}
      {popup?.kind === 'rename' && <ItemRenamePopover item={popup.node} point={popup.point}
        on_cancel={() => setPopup(null)} on_submit={title => {
          setPopup(null)
          onRename(popup.node, title)
        }} />}
      {popup?.kind === 'delete' && <ItemDeleteConfirmPopover point={popup.point} message={popup.message}
        on_cancel={() => setPopup(null)} on_confirm={() => {
          setPopup(null)
          onDelete(popup.node)
        }} />}
    </section>
  )
}
