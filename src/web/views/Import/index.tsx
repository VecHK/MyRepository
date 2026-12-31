import { PaneContext } from '../../workspace/useWorkspace'
import { menuClickPoint, useContextMenuTrigger, type MenuAnchor } from '../../components/Menu'
import Button from '../../components/Button'
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Executor } from 'vait'

import { item_tag_ids } from '../../../shared/item'
import { viewedAt } from '../../../shared/attributes'
import type { ContentItemView, Item, ItemID } from '../../../shared/item'
import type { Tag, TagID } from '../../../shared/tag'
import {
  apply_bulk_steps,
  apply_bulk_tag_steps,
  steps_are_tag_only,
  type BulkItemPatch,
  type BulkStep,
} from '../../../shared/bulk-transform-steps'
import { blobUrl, requestAction } from 'web/api/action'
import { appAlert, appConfirm } from 'web/components/WindowDialog'
import { useWindowDialogStore } from 'web/components/WindowDialog/store'
import { TicksSlider } from 'web/components/TicksSlider/TicksSlider'
import {
  MARQUEE_DRAG_THRESHOLD_PX,
  buildMarqueeBox,
  collectIntersectingIds,
  computeAutoScrollStep,
  mergeMarqueeSelection,
  resolveMarqueeSelectionMode,
  sameIdList,
  suppressNextClickOnce,
  type MarqueeBox,
  type MarqueeSelectionMode,
  type PositionedItemBox,
} from 'web/utils/marquee-selection'
import { describe_bulk_step } from '../BulkTransform/bulk-transform'
import { evaluate_bulk_expression } from '../BulkTransform/expression'
import { computeDeleteConfirmPosition } from '../Library/shared/delete-confirm-position'
import { useConfirmActionArm } from '../Library/shared/confirm-action-arm'
import ItemMenu from '../Library/ItemMenu'
import type { CoverClickEvent, MenuPoint } from '../Library/types'
import { resolveCoverShower } from '../Library/cover-shower/selection'
import ItemDeleteConfirmPopover from '../Library/shared/ItemDeleteConfirmPopover'
import ItemRenamePopover from '../Library/shared/ItemRenamePopover'
import ItemViewedAtPopover from '../Library/shared/ItemViewedAtPopover'
import ItemRawDataDialog from '../Library/shared/ItemRawDataDialog'
import { download_single_item, get_download_label } from '../Library/shared/download'
import { useItemChildrenWindowStore } from '../Library/shared/item-children-window-store'
import { subscribe_item_updates } from '../Library/shared/item-updates'
import { useTarDownloadStore } from '../Library/shared/tar-download-store'
import { hasRelatedTag } from '../Library/shared/related-items'
import { useLibraryTagInfo } from '../Library/shared/useLibraryTagInfo'
import {
  BulkStepRow,
  create_step_draft,
  get_step_drafts_error,
  to_complete_steps,
  to_step_draft,
  type BulkStepDraft,
} from '../BulkTransform/BulkStepEditor'
import type { ImportDropPayload, ImportDropSource } from './import-drop'
import { is_image_file } from './import-drop'
import {
  defaultImportOptionRuleSettings,
  getImportOptionChildSteps,
  getImportOptionAcceptDepth,
  importOptionAcceptsDropSource,
  type ImportOptionAcceptMode,
  type ImportOptionChildMode,
  type ImportOptionRuleSettings,
  type ImportUploadOption,
} from './import-option-data'
import {
  getImportMediaKind,
  IMPORT_MEDIA_TAG_NAMES,
  type ImportMediaKind,
} from './import-media-type'
import { upload_import_source, type ImportUploadProgress } from './import-upload'
import {
  IMPORTED_IN_WHITEBOARD_TAG_NAME,
  IMPORT_WHITEBOARD_ATTRIBUTE,
  defaultImportWhiteboardPosition,
  parseImportWhiteboardPosition,
  withImportWhiteboardPosition,
  withoutImportWhiteboardPosition,
  type ImportWhiteboardPosition,
} from './import-whiteboard-data'
import { useImportOptions } from './useImportOptions'
import {
  useImportWhiteboardItems,
  type ImportWhiteboardEntry,
} from './useImportWhiteboardItems'
import './index.scss'

const NODE_WIDTH_PX = 188
const OPTION_NODE_WIDTH_PX = 224
const NODE_EDGE_PADDING_PX = 12
const DROP_CASCADE_PX = 22
const DRAG_MOVE_THRESHOLD_PX = 4
const IMPORT_UPLOAD_CONCURRENCY_TICKS = [1, 2, 4, 8, 16] as const
const DEFAULT_IMPORT_UPLOAD_CONCURRENCY = 1
const IMPORT_UPLOAD_CONCURRENCY_TRACK_WIDTH_PX = 120

type LocalUploadNode = {
  id: string
  source: ImportDropSource
  x: number
  y: number
  status: 'uploading' | 'error' | 'absorbing'
  progress: ImportUploadProgress | null
  error: string | null
  upload_option: ImportUploadOption | null
}

type DragView =
  | {
    kind: 'option'
    id: ItemID
    x: number
    y: number
    hovered_option_id: null
  }
  | {
    kind: 'item'
    positions: ReadonlyMap<ItemID, ImportWhiteboardPosition>
    hovered_option_id: ItemID | null
  }

type BoardDragState =
  | {
    kind: 'option'
    id: ItemID
    pointer_id: number
    start_client_x: number
    start_client_y: number
    start_x: number
    start_y: number
    current_x: number
    current_y: number
    moved: boolean
  }
  | {
    kind: 'item'
    anchor_id: ItemID
    pointer_id: number
    start_client_x: number
    start_client_y: number
    modifier_kind: 'toggle' | 'add' | 'none'
    items: Array<{ id: ItemID; start_x: number; start_y: number }>
    dx: number
    dy: number
    moved: boolean
  }

let next_node_number = 0

function create_node_id(): string {
  next_node_number += 1
  return `import-node-${Date.now()}-${next_node_number}`
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function use_object_url(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (file === null) {
      setUrl(null)
      return
    }
    const next_url = URL.createObjectURL(file)
    setUrl(next_url)
    return () => {
      URL.revokeObjectURL(next_url)
    }
  }, [file])
  return url
}

function preview_file_for_source(source: ImportDropSource): File | null {
  const candidate = source.kind === 'file'
    ? source.files[0]?.file
    : source.files.find(item => is_image_file(item.file))?.file
  if (candidate === undefined || candidate === null || !is_image_file(candidate)) {
    return null
  }
  return candidate
}

function file_extension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1
    ? name.slice(dot + 1).toUpperCase().slice(0, 5)
    : 'FILE'
}

function option_summary(option: ImportUploadOption): string {
  const steps = option.steps.map(describe_bulk_step).join('；')
  const distance = option.child_depth === 0 ? '全部层级' : `最多 ${option.child_depth} 层`
  const child = option.child_mode === 'none'
    ? '子项：不应用'
    : option.child_mode === 'same'
      ? `子项：应用同一规则（${distance}）`
      : `子项：应用不同规则（${distance}）`
  const accept = option.accept_mode === 'any'
    ? '接收：任意 Item'
    : option.accept_mode === 'leaf_only'
      ? '接收：仅无子项 Item'
      : `接收：最多 ${option.accept_depth} 层子树`
  return [steps, child, accept].filter(text => text.length > 0).join('；')
}

const IMPORT_OPTION_CHILD_MODE_OPTIONS: ReadonlyArray<{
  value: ImportOptionChildMode
  label: string
}> = [
  { value: 'none', label: '不应用' },
  { value: 'same', label: '应用' },
  { value: 'different', label: '应用不同规则' },
]

const IMPORT_OPTION_ACCEPT_MODE_OPTIONS: ReadonlyArray<{
  value: ImportOptionAcceptMode
  label: string
}> = [
  { value: 'any', label: '任意 Item' },
  { value: 'leaf_only', label: '仅接受无子项 Item' },
  { value: 'max_depth', label: '最多 N 层子树' },
]

function import_option_accept_limit_text(option: ImportUploadOption): string {
  if (option.accept_mode === 'leaf_only') {
    return '仅接受无子项 Item'
  }
  if (option.accept_mode === 'max_depth') {
    return `最多接受 ${option.accept_depth} 层子树`
  }
  return ''
}

async function import_option_rejects_whiteboard_item(
  option: ImportUploadOption,
  item: Item,
): Promise<boolean> {
  const max_child_depth = getImportOptionAcceptDepth(option)
  if (max_child_depth === null) {
    return false
  }
  let frontier: ItemID[] = [...item.children]
  let depth = 1
  while (frontier.length > 0) {
    if (depth > max_child_depth) {
      return true
    }
    const children = await requestAction('getItems', frontier)
    frontier = children.flatMap(child => child.children)
    depth += 1
  }
  return false
}

function LocalUploadNodeView({
  node,
  on_retry,
  on_remove,
  on_absorb_finished,
}: {
  node: LocalUploadNode
  on_retry: () => void
  on_remove: () => void
  on_absorb_finished: () => void
}) {
  const preview_url = use_object_url(preview_file_for_source(node.source))
  const is_folder = node.source.kind === 'folder'
  const article_ref = useRef<HTMLElement>(null)
  const on_absorb_finished_ref = useRef(on_absorb_finished)
  on_absorb_finished_ref.current = on_absorb_finished

  useEffect(() => {
    if (node.status !== 'absorbing') {
      return
    }
    const article = article_ref.current
    const option = node.upload_option
    if (article === null || option === null) {
      on_absorb_finished_ref.current()
      return
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      on_absorb_finished_ref.current()
      return
    }
    const option_card = document.querySelector<HTMLElement>(
      `.import-option-node[data-import-option-id="${option.id}"] .import-option-node-card`,
    )
    if (option_card === null) {
      on_absorb_finished_ref.current()
      return
    }

    const from = article.getBoundingClientRect()
    const to = option_card.getBoundingClientRect()
    const dx = to.left + to.width / 2 - (from.left + from.width / 2)
    const dy = to.top + to.height / 2 - (from.top + from.height / 2)
    const animation = article.animate([
      { transform: 'translate(0px, 0px) scale(1)', opacity: 1 },
      {
        transform: `translate(${dx * 0.55}px, ${dy * 0.55}px) scale(0.68)`,
        opacity: 0.55,
        offset: 0.55,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.1)`,
        opacity: 0,
      },
    ], {
      duration: 420,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'forwards',
    })
    let cancelled = false
    animation.finished.then(() => {
      if (!cancelled) {
        on_absorb_finished_ref.current()
      }
    }).catch(() => {})
    return () => {
      cancelled = true
      animation.cancel()
    }
  }, [node.status, node.upload_option])

  const is_absorbing = node.status === 'absorbing'
  return (
    <article
      ref={article_ref}
      className={`import-node import-upload-node import-node-${node.source.kind}${is_absorbing ? ' is-absorbing' : ''}`}
      style={{ left: node.x, top: node.y, width: NODE_WIDTH_PX }}
    >
      <div className="import-node-card">
        <div className="import-node-preview">
          {preview_url !== null
            ? <img src={preview_url} alt="" draggable={false} />
            : <span className="import-node-placeholder">{is_folder ? '文件夹' : file_extension(node.source.name)}</span>}
          {is_folder && (
            <span className="import-node-file-count">{node.source.files.length}</span>
          )}
        </div>
        <div className="import-node-name" title={node.source.name}>{node.source.name}</div>
        <div className="import-node-kind">
          {is_folder ? `文件夹 · ${node.source.files.length} 个文件` : '单个文件'}
        </div>
      </div>
      <div
        className={`import-node-status${node.status === 'error' ? ' is-error' : ''}${is_absorbing ? ' is-success' : ''}`}
      >
        {node.status === 'uploading'
          ? (
            <>
              <strong>正在上传…</strong>
              <span>
                {node.progress === null || node.progress.total === 0
                  ? '请稍候'
                  : `${node.progress.done} / ${node.progress.total}`}
              </span>
              {node.upload_option !== null && (
                <span>上传选项：{node.upload_option.name}</span>
              )}
            </>
          )
          : is_absorbing
            ? (
              <>
                <strong>上传完成</strong>
                <span>正在添加到上传选项…</span>
              </>
            )
          : (
            <>
              <strong>上传失败</strong>
              <span>{node.error ?? '请重试'}</span>
              <div className="import-node-status-actions">
                <button type="button" onClick={on_retry}>重试</button>
                <button type="button" onClick={on_remove}>移除</button>
              </div>
            </>
          )}
      </div>
    </article>
  )
}

function ImportDeleteControl({
  title,
  child_count,
  disabled,
  on_confirm,
}: {
  title: string
  child_count: number | null
  disabled: boolean
  on_confirm: () => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [anchor_point, setAnchorPoint] = useState<{ x: number; y: number } | null>(null)
  const { is_armed, restart: restart_confirm_arm } = useConfirmActionArm(
    open && position !== null,
    `${title}:${anchor_point?.x ?? ''}:${anchor_point?.y ?? ''}`,
  )
  const button_ref = useRef<HTMLButtonElement>(null)
  const tooltip_ref = useRef<HTMLDivElement>(null)
  const cancel_ref = useRef<HTMLButtonElement>(null)
  const tooltip_id = useId()

  function close() {
    setOpen(false)
    setPosition(null)
    setAnchorPoint(null)
  }

  useEffect(() => {
    if (disabled) {
      setOpen(false)
      setPosition(null)
      setAnchorPoint(null)
    }
  }, [disabled])

  useEffect(() => {
    if (!open) {
      return
    }
    cancel_ref.current?.focus({ preventScroll: true })

    function on_pointer_down(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) {
        return
      }
      if (
        button_ref.current?.contains(target)
        || tooltip_ref.current?.contains(target)
      ) {
        return
      }
      setOpen(false)
      setPosition(null)
    }

    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      setOpen(false)
      setPosition(null)
      setAnchorPoint(null)
      button_ref.current?.focus()
    }

    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || anchor_point === null) {
      return
    }
    const point = anchor_point
    const tooltip = tooltip_ref.current
    if (tooltip === null) {
      return
    }

    function update_position() {
      if (tooltip_ref.current === null || cancel_ref.current === null) {
        return
      }
      const next = computeDeleteConfirmPosition({
        point,
        panel: tooltip_ref.current.getBoundingClientRect(),
        cancel: cancel_ref.current.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
      })
      setPosition(current => (
        current !== null
        && current.top === next.top
        && current.left === next.left
          ? current
          : next
      ))
    }

    update_position()
    window.addEventListener('resize', update_position)
    window.addEventListener('scroll', update_position, true)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_position)
      observer.observe(tooltip)
    }
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
      observer?.disconnect()
    }
  }, [open, anchor_point])

  const tooltip_style: CSSProperties = position === null
    ? { visibility: 'hidden' }
    : { top: position.top, left: position.left }

  function confirm_delete() {
    if (!is_armed) {
      restart_confirm_arm()
      return
    }
    close()
    void on_confirm()
  }

  return (
    <>
      <button
        ref={button_ref}
        type="button"
        className="import-node-remove"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? tooltip_id : undefined}
        onClick={event => {
          event.stopPropagation()
          if (open) {
            close()
          } else {
            setAnchorPoint(menuClickPoint(event))
            setPosition(null)
            setOpen(true)
          }
        }}
        onPointerDown={event => event.stopPropagation()}
      >删除</button>
      {open && createPortal(
        <div
          ref={tooltip_ref}
          id={tooltip_id}
          className="import-delete-tooltip"
          role="dialog"
          aria-label={`确认删除「${title}」`}
          style={tooltip_style}
        >
          <div className="import-delete-tooltip-title">删除这个项目？</div>
          <div className="import-delete-tooltip-message">确定删除「{title}」吗？</div>
          {child_count !== null && child_count > 0 && (
            <div className="import-delete-tooltip-detail">
              文件夹内的 {child_count} 个子项目也会一起删除。
            </div>
          )}
          <div className="import-delete-tooltip-actions">
            <Button
              ref={cancel_ref}
              color-theme="normal"
              showShadow={false}
              className="import-delete-tooltip-cancel"
              onClick={close}
            >取消</Button>
            <Button
              color-theme="danger"
              showShadow={false}
              className="import-delete-tooltip-confirm"
              aria-disabled={!is_armed}
              onClick={confirm_delete}
            >确认删除</Button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

function WhiteboardItemNodeView({
  entry,
  x,
  y,
  is_selected,
  is_dragging,
  is_busy,
  on_context_menu,
  on_double_click,
  on_delete,
  on_pointer_down,
  on_pointer_move,
  on_pointer_up,
  on_pointer_cancel,
}: {
  entry: ImportWhiteboardEntry
  x: number
  y: number
  is_selected: boolean
  is_dragging: boolean
  is_busy: boolean
  on_context_menu: (anchor: MenuAnchor) => void
  on_double_click: () => void
  on_delete: () => void
  on_pointer_down: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_move: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_up: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_cancel: (event: ReactPointerEvent<HTMLElement>) => void
}) {
  const item = entry.item
  const contextMenu = useContextMenuTrigger(on_context_menu, true)
  const is_folder = item.role === 'entity'
  const child_ids = item.children
  const cover_url = item.cover === null ? null : blobUrl(item.cover.blob_id)
  return (
    <article
      className={`import-node import-node-${is_folder ? 'folder' : 'file'}${is_selected ? ' is-selected' : ''}${is_dragging ? ' is-dragging' : ''}${is_busy ? ' is-busy' : ''}`}
      style={{ left: x, top: y, width: NODE_WIDTH_PX }}
      data-import-item-id={item.id}
      onContextMenu={contextMenu.onContextMenu}
      onDoubleClick={event => {
        if (
          event.target instanceof Element
          && event.target.closest('button, input, select, textarea, a') !== null
        ) {
          return
        }
        event.preventDefault()
        on_double_click()
      }}
      onPointerDown={event => {
        contextMenu.onPointerDown(event)
        if (!event.defaultPrevented) on_pointer_down(event)
      }}
      onPointerMove={on_pointer_move}
      onPointerUp={on_pointer_up}
      onPointerCancel={on_pointer_cancel}
    >
      <div className="import-node-card" title="按住拖动；拖到上传选项上应用上传选项">
        <div className="import-node-preview">
          {cover_url === null
            ? <span className="import-node-placeholder">{is_folder ? '文件夹' : file_extension(item.title)}</span>
            : <img src={cover_url} alt="" draggable={false} />}
          {is_folder && (
            <span className="import-node-file-count">{child_ids.length}</span>
          )}
        </div>
        <div className="import-node-name" title={item.title}>{item.title}</div>
        <div className="import-node-kind">
          {is_folder ? `文件夹 · ${child_ids.length} 个文件` : '已上传项目'}
        </div>
      </div>
      <div className="import-node-footer">
        <span>{is_busy ? '正在应用…' : '白板项目'}</span>
        <ImportDeleteControl
          title={item.title}
          child_count={is_folder ? child_ids.length : null}
          disabled={is_busy}
          on_confirm={on_delete}
        />
      </div>
    </article>
  )
}

function UploadOptionNodeView({
  option,
  x,
  y,
  is_hovered,
  is_dragging,
  on_pointer_down,
  on_pointer_move,
  on_pointer_up,
  on_pointer_cancel,
}: {
  option: ImportUploadOption
  x: number
  y: number
  is_hovered: boolean
  is_dragging: boolean
  on_pointer_down: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_move: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_up: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_cancel: (event: ReactPointerEvent<HTMLElement>) => void
}) {
  return (
    <article
      className={`import-node import-option-node${is_hovered ? ' is-drop-hover' : ''}${is_dragging ? ' is-dragging' : ''}`}
      style={{ left: x, top: y, width: OPTION_NODE_WIDTH_PX }}
      data-import-option-id={option.id}
      onPointerDown={on_pointer_down}
      onPointerMove={on_pointer_move}
      onPointerUp={on_pointer_up}
      onPointerCancel={on_pointer_cancel}
    >
      <div className="import-option-node-card">
        <span className="import-option-node-kicker">上传选项</span>
        <strong>{option.name}</strong>
        <span className="import-option-node-steps">
          {option_summary(option) || '不配置步骤'}
        </span>
        <span className="import-option-node-hint">拖文件到这里</span>
      </div>
    </article>
  )
}

type OptionEditorState = {
  option: ImportUploadOption | null
  name: string
  steps: BulkStepDraft[]
  child_mode: ImportOptionChildMode
  child_depth: string
  child_steps: BulkStepDraft[]
  accept_mode: ImportOptionAcceptMode
  accept_depth: string
}

function ImportOptionsPanel({
  options,
  loading,
  error,
  on_close,
  on_save,
  on_delete,
  on_reload,
  initial_edit_option_id = null,
}: {
  options: ImportUploadOption[]
  loading: boolean
  error: string | null
  on_close: () => void
  initial_edit_option_id?: ItemID | null
  on_save: (
    option: ImportUploadOption | null,
    name: string,
    steps: ReturnType<typeof to_complete_steps>,
    rule: ImportOptionRuleSettings,
  ) => Promise<void>
  on_delete: (option: ImportUploadOption) => Promise<void>
  on_reload: () => void
}) {
  const [editor, setEditor] = useState<OptionEditorState | null>(null)
  const [saving, setSaving] = useState(false)
  const [save_error, setSaveError] = useState<string | null>(null)
  const next_step_id_ref = useRef(1)
  const initial_edit_checked_ref = useRef(false)

  useEffect(() => {
    if (
      initial_edit_option_id === null
      || initial_edit_checked_ref.current
    ) {
      return
    }
    const option = options.find(candidate => candidate.id === initial_edit_option_id)
    if (option === undefined) {
      return
    }
    initial_edit_checked_ref.current = true
    open_edit(option)
  }, [initial_edit_option_id, options])

  function open_create() {
    const first_step = create_step_draft(1, 'append')
    const rule = defaultImportOptionRuleSettings()
    next_step_id_ref.current = first_step.id + 1
    setSaveError(null)
    setEditor({
      option: null,
      name: '',
      steps: [first_step],
      child_mode: rule.child_mode,
      child_depth: String(rule.child_depth),
      child_steps: [],
      accept_mode: rule.accept_mode,
      accept_depth: String(rule.accept_depth),
    })
  }

  function open_edit(option: ImportUploadOption) {
    // Step IDs are only React keys. Re-number them on load so options saved
    // before the ID collision fix still edit one step at a time.
    const steps = option.steps.map((step, index) => ({
      ...to_step_draft(step),
      id: index + 1,
    }))
    const child_steps = option.child_steps.map((step, index) => ({
      ...to_step_draft(step),
      id: steps.length + index + 1,
    }))
    next_step_id_ref.current = steps.length + child_steps.length + 1
    setSaveError(null)
    setEditor({
      option,
      name: option.name,
      steps,
      child_mode: option.child_mode,
      child_depth: String(option.child_depth),
      child_steps,
      accept_mode: option.accept_mode,
      accept_depth: String(option.accept_depth),
    })
  }

  function add_step() {
    const id = next_step_id_ref.current
    next_step_id_ref.current += 1
    setEditor(current => current === null
      ? current
      : { ...current, steps: [...current.steps, { id, kind: null }] })
  }

  function change_step(index: number, next_step: BulkStepDraft) {
    setEditor(current => current === null
      ? current
      : {
          ...current,
          steps: current.steps.map((step, step_index) => (
            step_index === index ? next_step : step
          )),
        })
  }

  function move_step(index: number, offset: -1 | 1) {
    setEditor(current => {
      if (current === null) {
        return current
      }
      const target = index + offset
      if (target < 0 || target >= current.steps.length) {
        return current
      }
      const next = [...current.steps]
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...current, steps: next }
    })
  }

  function remove_step(index: number) {
    setEditor(current => current === null
      ? current
      : { ...current, steps: current.steps.filter((_, i) => i !== index) })
  }

  function add_child_step() {
    const id = next_step_id_ref.current
    next_step_id_ref.current += 1
    setEditor(current => current === null
      ? current
      : { ...current, child_steps: [...current.child_steps, { id, kind: null }] })
  }

  function change_child_step(index: number, next_step: BulkStepDraft) {
    setEditor(current => current === null
      ? current
      : {
          ...current,
          child_steps: current.child_steps.map((step, step_index) => (
            step_index === index ? next_step : step
          )),
        })
  }

  function move_child_step(index: number, offset: -1 | 1) {
    setEditor(current => {
      if (current === null) {
        return current
      }
      const target = index + offset
      if (target < 0 || target >= current.child_steps.length) {
        return current
      }
      const next = [...current.child_steps]
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...current, child_steps: next }
    })
  }

  function remove_child_step(index: number) {
    setEditor(current => current === null
      ? current
      : { ...current, child_steps: current.child_steps.filter((_, i) => i !== index) })
  }

  async function save() {
    if (editor === null) {
      return
    }
    const name = editor.name.trim()
    if (name.length === 0) {
      setSaveError('请输入上传选项名称')
      return
    }
    const steps_error = get_step_drafts_error(editor.steps)
    if (steps_error !== null) {
      setSaveError(steps_error)
      return
    }
    const depth_text = editor.child_depth.trim()
    const depth = /^\d+$/.test(depth_text) ? Number(depth_text) : Number.NaN
    if (
      editor.child_mode !== 'none'
      && (!Number.isSafeInteger(depth) || depth < 0)
    ) {
      setSaveError('层级深度必须是非负整数')
      return
    }
    const accept_depth_text = editor.accept_depth.trim()
    const accept_depth = /^\d+$/.test(accept_depth_text) ? Number(accept_depth_text) : Number.NaN
    if (
      editor.accept_mode === 'max_depth'
      && (!Number.isSafeInteger(accept_depth) || accept_depth < 1)
    ) {
      setSaveError('接收规则的层级必须是正整数')
      return
    }
    let child_steps: BulkStep[] = []
    if (editor.child_mode === 'different') {
      const child_steps_error = get_step_drafts_error(editor.child_steps)
      if (child_steps_error !== null) {
        setSaveError(`子项目步骤：${child_steps_error}`)
        return
      }
      child_steps = to_complete_steps(editor.child_steps)
    }
    setSaving(true)
    setSaveError(null)
    try {
      await on_save(editor.option, name, to_complete_steps(editor.steps), {
        child_mode: editor.child_mode,
        child_depth: editor.child_mode === 'none' ? 0 : depth,
        child_steps,
        accept_mode: editor.accept_mode,
        accept_depth: editor.accept_mode === 'max_depth' ? accept_depth : 1,
      })
      setEditor(null)
    } catch (save_error_value) {
      console.error('保存上传选项失败', save_error_value)
      setSaveError(`保存失败：${error_message(save_error_value)}`)
    } finally {
      setSaving(false)
    }
  }

  async function remove_option(option: ImportUploadOption) {
    const confirmed = await appConfirm(`删除上传选项「${option.name}」？`, {
      title: '删除上传选项',
      confirmLabel: '删除',
      tone: 'danger',
    })
    if (!confirmed) {
      return
    }
    try {
      await on_delete(option)
    } catch (delete_error) {
      console.error('删除上传选项失败', delete_error)
      await appAlert(`删除上传选项失败：${error_message(delete_error)}`)
    }
  }

  return (
    <div
      className="import-options-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget && editor === null) {
          on_close()
        }
      }}
    >
      <aside className="import-options-panel" role="dialog" aria-modal="true" aria-label="上传选项">
        <div className="import-options-head">
          <h2>上传选项</h2>
          <button type="button" className="import-icon-button" aria-label="关闭上传选项" onClick={on_close}>×</button>
        </div>
        <div className="import-options-body">
          {editor === null
            ? (
              <>
                <p className="import-options-help">
                  上传选项由 MyRepository 中带 <code>sys/repository_import_options</code> 标签的 Item 保存。步骤中的 JS 表达式在当前浏览器执行，只应填写可信内容。
                </p>
                {error !== null && (
                  <div className="import-options-error">
                    {error}
                    <button type="button" className="import-text-button" onClick={on_reload}>重试</button>
                  </div>
                )}
                <button
                  type="button"
                  className="import-options-new"
                  disabled={loading || saving}
                  onClick={open_create}
                >＋ 新建上传选项</button>
                {loading
                  ? <p className="import-options-note">正在加载…</p>
                  : options.length === 0
                    ? <p className="import-options-note">还没有自定义上传选项。也可以把文件直接拖到白板空白处。</p>
                    : (
                      <ul className="import-options-list">
                        {options.map(option => (
                          <li key={option.id} className="import-options-item">
                            <div className="import-options-item-main">
                              <strong>{option.name}</strong>
                              <span>{option_summary(option) || '未配置步骤'}</span>
                            </div>
                            <button type="button" className="import-options-edit" onClick={() => open_edit(option)}>编辑</button>
                            <button type="button" className="import-options-delete" onClick={() => { void remove_option(option) }}>删除</button>
                          </li>
                        ))}
                      </ul>
                    )}
              </>
            )
            : (
              <>
                <div className="import-option-editor-title">{editor.option === null ? '新建上传选项' : '编辑上传选项'}</div>
                <label className="import-option-name-field">
                  <span>选项名称</span>
                  <input
                    value={editor.name}
                    autoFocus
                    placeholder="例如：上传为漫画"
                    onChange={event => setEditor(current => current === null
                      ? current
                      : { ...current, name: event.target.value })}
                  />
                </label>
                <label className="import-option-accept-field">
                  <span>接收规则</span>
                  <select
                    aria-label="接收规则"
                    value={editor.accept_mode}
                    disabled={saving}
                    onChange={event => setEditor(current => current === null
                      ? current
                      : {
                          ...current,
                          accept_mode: event.target.value as ImportOptionAcceptMode,
                        })}
                  >
                    {IMPORT_OPTION_ACCEPT_MODE_OPTIONS.map(option => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                  <span className="import-option-accept-hint">
                    仅接受无子项 Item 时，含子项的 Item 和系统文件夹都会被拒绝。
                  </span>
                  {editor.accept_mode === 'max_depth' && (
                    <div className="import-option-accept-depth-field">
                      <span>最多</span>
                      <input
                        aria-label="最多 N 层子树"
                        type="number"
                        min={1}
                        step={1}
                        value={editor.accept_depth}
                        disabled={saving}
                        onChange={event => setEditor(current => current === null
                          ? current
                          : { ...current, accept_depth: event.target.value })}
                      />
                      <span>层子树</span>
                      <span className="import-option-accept-depth-hint">
                        根不计入深度；1 表示允许直接子项，2 表示再包含孙项。
                      </span>
                    </div>
                  )}
                </label>
                <div className="import-option-steps-head">处理步骤</div>
                {editor.steps.length > 0 && (
                  <ol className="bulk-transform-steps import-option-steps">
                    {editor.steps.map((step, index) => (
                      <BulkStepRow
                        key={step.id}
                        step={step}
                        index={index}
                        total={editor.steps.length}
                        disabled={saving}
                        on_change={next_step => change_step(index, next_step)}
                        on_move={offset => move_step(index, offset)}
                        on_remove={() => remove_step(index)}
                      />
                    ))}
                  </ol>
                )}
                <button
                  type="button"
                  className="bulk-transform-add-step-button import-options-add-step"
                  disabled={saving}
                  onClick={add_step}
                >添加步骤</button>
                <div className="import-option-child-policy">
                  <label className="import-option-child-mode-field">
                    <span>子项目步骤</span>
                    <select
                      aria-label="子项目步骤规则"
                      value={editor.child_mode}
                      disabled={saving}
                      onChange={event => setEditor(current => current === null
                        ? current
                        : {
                            ...current,
                            child_mode: event.target.value as ImportOptionChildMode,
                          })}
                    >
                      {IMPORT_OPTION_CHILD_MODE_OPTIONS.map(option => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  {editor.child_mode !== 'none' && (
                    <>
                      <label className="import-option-child-depth-field">
                        <span>层级深度</span>
                        <input
                          aria-label="层级深度"
                          type="number"
                          min={0}
                          step={1}
                          value={editor.child_depth}
                          disabled={saving}
                          onChange={event => setEditor(current => current === null
                            ? current
                            : { ...current, child_depth: event.target.value })}
                        />
                        <span className="import-option-child-depth-hint">
                          0 = 所有层级；2 表示第 1 层和第 2 层
                        </span>
                      </label>
                      {editor.child_mode === 'different' && (
                        <div className="import-option-child-steps">
                          <div className="import-option-steps-head">子项目处理步骤</div>
                          {editor.child_steps.length > 0 && (
                            <ol className="bulk-transform-steps import-option-steps">
                              {editor.child_steps.map((step, index) => (
                                <BulkStepRow
                                  key={step.id}
                                  step={step}
                                  index={index}
                                  total={editor.child_steps.length}
                                  disabled={saving}
                                  on_change={next_step => change_child_step(index, next_step)}
                                  on_move={offset => move_child_step(index, offset)}
                                  on_remove={() => remove_child_step(index)}
                                />
                              ))}
                            </ol>
                          )}
                          <button
                            type="button"
                            className="bulk-transform-add-step-button import-options-add-step"
                            disabled={saving}
                            onClick={add_child_step}
                          >添加子项目步骤</button>
                        </div>
                      )}
                    </>
                  )}
                </div>
                {save_error !== null && <div className="import-options-error" role="alert">{save_error}</div>}
                <div className="import-options-actions">
                  <Button
                    color-theme="normal"
                    showShadow={false}
                    className="import-options-cancel"
                    disabled={saving}
                    onClick={() => { setEditor(null); setSaveError(null) }}
                  >取消</Button>
                  <Button
                    color-theme="primary"
                    showShadow={false}
                    className="import-options-save"
                    disabled={saving}
                    onClick={() => { void save() }}
                  >{saving ? '保存中…' : '保存上传选项'}</Button>
                </div>
              </>
            )}
        </div>
      </aside>
    </div>
  )
}

export default function ImportView({
  pending_drop,
  dragging_option_id,
  on_pending_drop_consumed,
  quick_tags,
  onOpenItem,
  onRenameItem,
  onSetupBookTexture,
  onSetViewed,
  onOpenRelatedItems,
  onOpenGalleryItems,
  onToggleItemTag,
  on_selected_items_change,
  update_selected_items_tags_ref,
}: {
  pending_drop: ImportDropPayload | null
  dragging_option_id: ItemID | null
  on_pending_drop_consumed: () => void
  quick_tags: Tag[]
  onOpenItem: (item: Item, event: CoverClickEvent) => void
  onRenameItem: (item: Item, title: string) => void | Promise<void>
  onSetupBookTexture: (item: Item) => void
  onSetViewed: (item: Item, viewed_at: number | null) => void | Promise<void>
  onOpenRelatedItems: (item: Item) => void
  onOpenGalleryItems: (item: Item) => void
  onToggleItemTag: (item: Item, tag: Tag) => void | Promise<void>
  on_selected_items_change?: (items: Item[]) => void
  update_selected_items_tags_ref?: MutableRefObject<
    ((new_items: Pick<ContentItemView, 'id' | 'tags'>[]) => Promise<boolean>) | null
  >
}) {
  const [local_nodes, setLocalNodes] = useState<LocalUploadNode[]>([])
  const [upload_concurrency, setUploadConcurrency] = useState<number>(
    DEFAULT_IMPORT_UPLOAD_CONCURRENCY,
  )
  const [upload_executor] = useState<ReturnType<typeof Executor>>(
    () => Executor({ capacity: DEFAULT_IMPORT_UPLOAD_CONCURRENCY }),
  )
  const [drag_view, setDragView] = useState<DragView | null>(null)
  const [selected_item_ids, setSelectedItemIds] = useState<ItemID[]>([])
  const [marquee_box, setMarqueeBox] = useState<MarqueeBox | null>(null)
  const [drop_notice, setDropNotice] = useState<string | null>(null)
  const [options_open, setOptionsOpen] = useState(false)
  const [options_initial_edit_id, setOptionsInitialEditId] = useState<ItemID | null>(null)
  const [applying_item_ids, setApplyingItemIds] = useState<ItemID[]>([])
  const pane = useContext(PaneContext)
  const busy = pane?.busy
  const running = !!pending_drop || applying_item_ids.length > 0 || local_nodes.some(node => node.status === 'uploading')
  useLayoutEffect(() => {
    if (!running) return
    busy?.('正在上传或整理文件，请等待任务完成。')
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => {
      busy?.(null)
      window.removeEventListener('beforeunload', protect)
    }
  }, [busy, running])
  const scroll_ref = useRef<HTMLDivElement>(null)
  const board_ref = useRef<HTMLDivElement>(null)
  const drag_ref = useRef<BoardDragState | null>(null)
  const uploading_ids_ref = useRef(new Set<string>())
  const applying_item_ids_ref = useRef(new Set<ItemID>())
  const whiteboard_tag_promise_ref = useRef<Promise<TagID> | null>(null)
  const media_tag_promise_ref = useRef(new Map<ImportMediaKind, Promise<TagID>>())
  const {
    options,
    loading: options_loading,
    error: options_error,
    reload: reload_options,
    createOption,
    updateOption,
    setOptionPosition,
    deleteOption,
  } = useImportOptions()
  const {
    entries,
    setEntries,
    loading: whiteboard_loading,
    error: whiteboard_error,
    reload: reload_whiteboard,
  } = useImportWhiteboardItems()
  const [item_menu_state, setItemMenuState] = useState<{
    item_id: ItemID
    anchor: MenuAnchor
  } | null>(null)
  const [menu_delete_state, setMenuDeleteState] = useState<{
    entry: ImportWhiteboardEntry
    point: MenuPoint
    message: string
  } | null>(null)
  const [menu_rename_state, setMenuRenameState] = useState<{
    entry: ImportWhiteboardEntry
    point: MenuPoint
  } | null>(null)
  const [menu_viewed_state, setMenuViewedState] = useState<{
    entry: ImportWhiteboardEntry
    point: MenuPoint
  } | null>(null)
  const [raw_data_item, setRawDataItem] = useState<Item | null>(null)
  const library_tag_info = useLibraryTagInfo()
  const item_menu_entry = item_menu_state === null
    ? null
    : entries.find(entry => entry.item.id === item_menu_state.item_id) ?? null

  useEffect(() => subscribe_item_updates(updated_item => {
    setEntries(current => current.map(entry => (
      entry.item.id === updated_item.id && updated_item.role !== 'tag'
        ? { ...entry, item: updated_item }
        : entry
    )))
  }), [setEntries])

  useEffect(() => {
    if (item_menu_state === null) {
      return
    }
    if (!entries.some(entry => entry.item.id === item_menu_state.item_id)) {
      setItemMenuState(null)
    }
  }, [entries, item_menu_state])

  useEffect(() => {
    const valid_ids = new Set(entries.map(entry => entry.item.id))
    setSelectedItemIds(current => {
      const filtered = current.filter(id => valid_ids.has(id))
      return filtered.length === current.length ? current : filtered
    })
  }, [entries])

  const selected_id_set = useMemo(
    () => new Set(selected_item_ids),
    [selected_item_ids],
  )
  const selected_entries = useMemo(
    () => entries.filter(entry => selected_id_set.has(entry.item.id)),
    [entries, selected_id_set],
  )

  useEffect(() => {
    on_selected_items_change?.(selected_entries.map(entry => entry.item))
  }, [on_selected_items_change, selected_entries])

  const selected_item_ids_ref = useRef(selected_item_ids)
  selected_item_ids_ref.current = selected_item_ids

  useEffect(() => {
    const board = board_ref.current
    const scroller = scroll_ref.current
    if (board === null || scroller === null) {
      return
    }

    type BoardMarqueeSession = {
      pointer_id: number
      start_client_x: number
      start_client_y: number
      last_client_x: number
      last_client_y: number
      start_bx: number
      start_by: number
      mode: MarqueeSelectionMode
      initial_selected_ids: ItemID[]
      last_emitted_ids: ItemID[]
      moved: boolean
    }

    let session: BoardMarqueeSession | null = null
    let auto_scroll_raf: number | null = null

    function stop_auto_scroll() {
      if (auto_scroll_raf !== null) {
        window.cancelAnimationFrame(auto_scroll_raf)
        auto_scroll_raf = null
      }
    }

    function client_to_board_point(client_x: number, client_y: number) {
      const current_board = board_ref.current
      if (current_board === null) {
        return { x: 0, y: 0 }
      }
      const rect = current_board.getBoundingClientRect()
      return {
        x: clamp(client_x - rect.left, 0, current_board.clientWidth),
        y: clamp(client_y - rect.top, 0, current_board.clientHeight),
      }
    }

    function collect_board_item_boxes(current_board: HTMLElement): Array<PositionedItemBox<ItemID>> {
      const boxes: Array<PositionedItemBox<ItemID>> = []
      for (const node of Array.from(
        current_board.querySelectorAll<HTMLElement>('[data-import-item-id]'),
      )) {
        const raw_id = Number(node.dataset.importItemId)
        if (
          !Number.isSafeInteger(raw_id)
          || raw_id <= 0
          || applying_item_ids_ref.current.has(raw_id as ItemID)
        ) {
          continue
        }
        const left = node.offsetLeft
        const top = node.offsetTop
        const width = node.offsetWidth
        const height = node.offsetHeight
        if (width <= 0 || height <= 0) {
          continue
        }
        boxes.push({
          id: raw_id as ItemID,
          left,
          top,
          right: left + width,
          bottom: top + height,
        })
      }
      return boxes
    }

    function apply_marquee_update(active: BoardMarqueeSession) {
      const current_board = board_ref.current
      if (current_board === null) {
        return
      }
      const current_point = client_to_board_point(
        active.last_client_x,
        active.last_client_y,
      )
      const box = buildMarqueeBox(
        { x: active.start_bx, y: active.start_by },
        current_point,
      )
      setMarqueeBox(box)

      const hit_ids = collectIntersectingIds(
        box,
        collect_board_item_boxes(current_board),
      )
      const next_ids = mergeMarqueeSelection({
        initial_ids: active.initial_selected_ids,
        hit_ids,
        mode: active.mode,
      })
      if (!sameIdList(active.last_emitted_ids, next_ids)) {
        active.last_emitted_ids = next_ids
        setSelectedItemIds(next_ids)
      }
    }

    function tick_auto_scroll() {
      auto_scroll_raf = null
      const current_scroller = scroll_ref.current
      if (session === null || !session.moved || current_scroller === null) {
        return
      }
      const rect = current_scroller.getBoundingClientRect()
      const step_x = computeAutoScrollStep(
        session.last_client_x,
        rect.left,
        rect.right,
      )
      const step_y = computeAutoScrollStep(
        session.last_client_y,
        rect.top,
        rect.bottom,
      )
      if (step_x !== 0 || step_y !== 0) {
        const before_left = current_scroller.scrollLeft
        const before_top = current_scroller.scrollTop
        current_scroller.scrollBy(step_x, step_y)
        if (
          current_scroller.scrollLeft !== before_left
          || current_scroller.scrollTop !== before_top
        ) {
          apply_marquee_update(session)
        }
      }
      auto_scroll_raf = window.requestAnimationFrame(tick_auto_scroll)
    }

    function on_board_scroll() {
      if (session !== null && session.moved) {
        apply_marquee_update(session)
      }
    }

    function cleanup_session() {
      stop_auto_scroll()
      window.removeEventListener('pointermove', on_window_pointer_move)
      window.removeEventListener('pointerup', on_window_pointer_up)
      window.removeEventListener('pointercancel', on_window_pointer_cancel)
      scroll_ref.current?.removeEventListener('scroll', on_board_scroll)
      document.body.classList.remove('is-marquee-selecting')
      session = null
      setMarqueeBox(null)
    }

    function on_window_pointer_move(event: PointerEvent) {
      if (session === null || event.pointerId !== session.pointer_id) {
        return
      }
      session.last_client_x = event.clientX
      session.last_client_y = event.clientY
      if (!session.moved) {
        const dist = Math.hypot(
          event.clientX - session.start_client_x,
          event.clientY - session.start_client_y,
        )
        if (dist < MARQUEE_DRAG_THRESHOLD_PX) {
          return
        }
        session.moved = true
        document.body.classList.add('is-marquee-selecting')
        scroll_ref.current?.addEventListener('scroll', on_board_scroll, { passive: true })
        auto_scroll_raf = window.requestAnimationFrame(tick_auto_scroll)
      }
      apply_marquee_update(session)
    }

    function on_window_pointer_up(event: PointerEvent) {
      if (session === null || event.pointerId !== session.pointer_id) {
        return
      }
      const finished = session
      cleanup_session()
      if (finished.moved) {
        suppressNextClickOnce()
        return
      }
      if (finished.mode === 'replace' && selected_item_ids_ref.current.length > 0) {
        setSelectedItemIds([])
      }
    }

    function on_window_pointer_cancel(event: PointerEvent) {
      if (session === null || event.pointerId !== session.pointer_id) {
        return
      }
      cleanup_session()
    }

    function on_board_pointer_down(event: PointerEvent) {
      if (
        event.button !== 0
        || !event.isPrimary
        || event.pointerType === 'touch'
        || session !== null
        || drag_ref.current !== null
      ) {
        return
      }
      const target = event.target
      if (!(target instanceof Element)) {
        return
      }
      if (
        target.closest(
          '.import-node, button, a, input, select, textarea, [role="button"], [contenteditable="true"]',
        ) !== null
      ) {
        return
      }
      setItemMenuState(null)
      const start_point = client_to_board_point(event.clientX, event.clientY)
      session = {
        pointer_id: event.pointerId,
        start_client_x: event.clientX,
        start_client_y: event.clientY,
        last_client_x: event.clientX,
        last_client_y: event.clientY,
        start_bx: start_point.x,
        start_by: start_point.y,
        mode: resolveMarqueeSelectionMode(event),
        initial_selected_ids: [...selected_item_ids_ref.current],
        last_emitted_ids: [...selected_item_ids_ref.current],
        moved: false,
      }
      window.addEventListener('pointermove', on_window_pointer_move)
      window.addEventListener('pointerup', on_window_pointer_up)
      window.addEventListener('pointercancel', on_window_pointer_cancel)
    }

    board.addEventListener('pointerdown', on_board_pointer_down)
    return () => {
      board.removeEventListener('pointerdown', on_board_pointer_down)
      cleanup_session()
    }
  }, [])

  useEffect(() => {
    function on_key_down(event: KeyboardEvent) {
      if (
        board_ref.current?.closest('[data-active="false"], [inert]')
        || options_open
        || item_menu_state !== null
        || menu_rename_state !== null
        || menu_delete_state !== null
        || menu_viewed_state !== null
        || raw_data_item !== null
        || useWindowDialogStore.getState().queue.length > 0
      ) {
        return
      }
      const active = document.activeElement
      if (
        active instanceof HTMLElement
        && (
          active.isContentEditable
          || active.closest('input, textarea, select, [role="dialog"], [role="alertdialog"]') !== null
        )
      ) {
        return
      }
      if (event.key === 'Escape' && selected_item_ids_ref.current.length > 0) {
        event.preventDefault()
        setSelectedItemIds([])
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        if (entries.length > 0) {
          event.preventDefault()
          setSelectedItemIds(entries.map(entry => entry.item.id))
        }
      }
    }
    window.addEventListener('keydown', on_key_down)
    return () => window.removeEventListener('keydown', on_key_down)
  }, [
    entries,
    item_menu_state,
    menu_delete_state,
    menu_rename_state,
    menu_viewed_state,
    options_open,
    raw_data_item,
  ])

  function get_whiteboard_tag_id(): Promise<TagID> {
    const cached = whiteboard_tag_promise_ref.current
    if (cached !== null) {
      return cached
    }
    const promise = requestAction(
      'getTagIfNoexistsWillCreateIt',
      IMPORTED_IN_WHITEBOARD_TAG_NAME,
    ).then(tag => tag.id)
    whiteboard_tag_promise_ref.current = promise
    promise.catch(() => {
      if (whiteboard_tag_promise_ref.current === promise) {
        whiteboard_tag_promise_ref.current = null
      }
    })
    return promise
  }

  function get_import_media_tag_id(kind: ImportMediaKind): Promise<TagID> {
    const cached = media_tag_promise_ref.current.get(kind)
    if (cached !== undefined) {
      return cached
    }
    const promise = requestAction(
      'getTagIfNoexistsWillCreateIt',
      IMPORT_MEDIA_TAG_NAMES[kind],
    ).then(tag => tag.id)
    media_tag_promise_ref.current.set(kind, promise)
    promise.catch(() => {
      if (media_tag_promise_ref.current.get(kind) === promise) {
        media_tag_promise_ref.current.delete(kind)
      }
    })
    return promise
  }

  async function apply_steps_to_import_item(
    item: Item,
    steps: readonly BulkStep[],
  ): Promise<Item> {
    const applied = apply_bulk_steps(item, steps, evaluate_bulk_expression)
    if (Object.keys(applied.patch).length > 0) {
      await requestAction('updateItem', {
        id: item.id,
        data: applied.patch,
      }, item)
    }
    return applied.next_item
  }

  function change_upload_concurrency(value: number) {
    setUploadConcurrency(value)
    upload_executor.setCapacity(value)
  }

  async function start_upload(
    node: LocalUploadNode,
    option: ImportUploadOption | null,
  ) {
    if (uploading_ids_ref.current.has(node.id)) {
      return
    }
    uploading_ids_ref.current.add(node.id)
    setLocalNodes(current => current.map(item => item.id === node.id
      ? {
          ...item,
          status: 'uploading',
          progress: { done: 0, total: node.source.files.length },
          error: null,
        }
      : item))

    try {
      const on_progress = (progress: ImportUploadProgress) => {
        setLocalNodes(current => current.map(item => item.id === node.id
          ? { ...item, progress }
          : item))
      }

      const media_tags_by_file = await Promise.all(
        node.source.files.map(async item => {
          const kind = getImportMediaKind(item.file.type)
          return kind === null ? [] : [await get_import_media_tag_id(kind)]
        }),
      )
      const apply_main_option = (tags: readonly TagID[]) => (
        option === null ? [...tags] : apply_bulk_tag_steps(tags, option.steps)
      )
      const child_option_steps = option === null ? null : getImportOptionChildSteps(option, 1)
      const file_tags = media_tags_by_file.map(tags => (
        node.source.kind === 'file'
          ? apply_main_option(tags)
          : child_option_steps === null
            ? [...tags]
            : apply_bulk_tag_steps(tags, child_option_steps)
      ))
      const root_media_tags = node.source.kind === 'file'
        ? media_tags_by_file[0] ?? []
        : []
      const root_tags = apply_main_option(root_media_tags)

      if (option === null) {
        const whiteboard_tag_id = await get_whiteboard_tag_id()
        const position = { x: node.x, y: node.y }
        const top_level_tags = [...new Set([...root_tags, whiteboard_tag_id])]
        const result = await upload_import_source(node.source, {
          file_tags,
          top_level_tags,
          top_level_attributes: withImportWhiteboardPosition({}, position),
          execute: upload_executor,
        }, on_progress)
        const saved_position = parseImportWhiteboardPosition(
          result.root_item.attributes,
        )
        const entry: ImportWhiteboardEntry = {
          item: result.root_item as ContentItemView,
          x: saved_position?.x ?? position.x,
          y: saved_position?.y ?? position.y,
          has_position: saved_position !== null,
        }
        setEntries(current => (
          current.some(item => item.item.id === entry.item.id)
            ? current
            : [...current, entry]
        ))
        setLocalNodes(current => current.filter(item => item.id !== node.id))
      } else {
        const needs_post_apply = node.source.kind === 'file'
          ? !steps_are_tag_only(option.steps)
          : (
            !steps_are_tag_only(option.steps)
            || (
              child_option_steps !== null
              && !steps_are_tag_only(child_option_steps)
            )
          )
        if (needs_post_apply) {
          await upload_import_source(node.source, {
            file_tags: media_tags_by_file.map(tags => [...tags]),
            top_level_tags: node.source.kind === 'file' ? [...root_media_tags] : [],
            execute: upload_executor,
            after_create: async ({ file_items, root_item }) => {
              if (node.source.kind === 'folder' && child_option_steps !== null) {
                for (const file_item of file_items) {
                  await apply_steps_to_import_item(file_item, child_option_steps)
                }
              }
              return await apply_steps_to_import_item(root_item, option.steps)
            },
          }, on_progress)
        } else {
          await upload_import_source(node.source, {
            file_tags,
            top_level_tags: root_tags,
            execute: upload_executor,
          }, on_progress)
        }
        setLocalNodes(current => current.map(item => item.id === node.id
          ? {
              ...item,
              status: 'absorbing',
              progress: null,
              error: null,
            }
          : item))
      }
    } catch (upload_error) {
      console.error('导入上传失败', upload_error)
      setLocalNodes(current => current.map(item => item.id === node.id
        ? {
            ...item,
            status: 'error',
            progress: null,
            error: error_message(upload_error),
          }
        : item))
    } finally {
      uploading_ids_ref.current.delete(node.id)
    }
  }

  async function persist_whiteboard_entry_position(
    entry: ImportWhiteboardEntry,
    position: ImportWhiteboardPosition,
  ): Promise<ImportWhiteboardEntry | null> {
    const attributes = withImportWhiteboardPosition(entry.item.attributes, position)
    const next: ImportWhiteboardEntry = {
      ...entry,
      ...position,
      has_position: true,
      item: { ...entry.item, attributes },
    }
    setEntries(current => current.map(item => (
      item.item.id === entry.item.id ? next : item
    )))
    try {
      await requestAction('updateItem', {
        id: entry.item.id,
        data: { attributes },
      }, entry.item)
      return next
    } catch (save_error) {
      console.error('保存白板坐标失败', save_error)
      setDropNotice(`保存白板坐标失败：${error_message(save_error)}`)
      return null
    }
  }

  async function apply_option_to_whiteboard_entries(
    target_entries: ImportWhiteboardEntry[],
    option: ImportUploadOption,
  ) {
    const actionable = target_entries.filter(
      entry => !applying_item_ids_ref.current.has(entry.item.id),
    )
    if (actionable.length === 0) {
      return
    }
    const ids = actionable.map(entry => entry.item.id)
    for (const id of ids) {
      applying_item_ids_ref.current.add(id)
    }
    setApplyingItemIds(current => [...new Set([...current, ...ids])])

    let applied_count = 0
    try {
      const whiteboard_tag_id = await get_whiteboard_tag_id()
      const applied_ids = new Set<ItemID>()
      const visited_child_ids = new Set<ItemID>()
      for (const entry of actionable) {
        let frontier: ItemID[] = [...entry.item.children]
        let child_depth = 1
        while (frontier.length > 0) {
          const child_steps = getImportOptionChildSteps(option, child_depth)
          if (child_steps === null) {
            break
          }
          const children = await requestAction('getItems', frontier)
          const next_frontier: ItemID[] = []
          for (const child of children) {
            if (visited_child_ids.has(child.id)) {
              continue
            }
            visited_child_ids.add(child.id)
            const applied = apply_bulk_steps(
              child,
              child_steps,
              evaluate_bulk_expression,
            )
            if (Object.keys(applied.patch).length > 0) {
              await requestAction('updateItem', {
                id: child.id,
                data: applied.patch,
              }, child)
            }
            next_frontier.push(...child.children)
          }
          frontier = next_frontier
          child_depth += 1
        }
        const applied = apply_bulk_steps(
          entry.item,
          option.steps,
          evaluate_bulk_expression,
        )
        const patch: BulkItemPatch = { ...applied.patch }
        const next_tags = applied.next_item.tags.filter(
          tag_id => tag_id !== whiteboard_tag_id,
        )
        const tags_changed = (
          next_tags.length !== entry.item.tags.length
          || next_tags.some((tag_id, index) => tag_id !== entry.item.tags[index])
        )
        if (tags_changed) {
          patch.tags = next_tags
        }
        if (patch.attributes !== undefined) {
          patch.attributes = withoutImportWhiteboardPosition(patch.attributes)
        } else if (IMPORT_WHITEBOARD_ATTRIBUTE in entry.item.attributes) {
          patch.attributes = withoutImportWhiteboardPosition(entry.item.attributes)
        }
        if (Object.keys(patch).length > 0) {
          await requestAction('updateItem', {
            id: entry.item.id,
            data: patch,
          }, entry.item)
        }
        applied_ids.add(entry.item.id)
        applied_count += 1
      }
      setEntries(current => current.filter(item => !applied_ids.has(item.item.id)))
      setDropNotice(
        applied_count > 1
          ? `已对 ${applied_count} 个项目应用上传选项「${option.name}」`
          : `已应用上传选项「${option.name}」`,
      )
    } catch (apply_error) {
      console.error('应用上传选项失败', apply_error)
      setDropNotice(`应用上传选项失败：${error_message(apply_error)}`)
      if (applied_count > 0) {
        await reload_whiteboard()
      }
    } finally {
      for (const id of ids) {
        applying_item_ids_ref.current.delete(id)
      }
      const id_set = new Set(ids)
      setApplyingItemIds(current => current.filter(id => !id_set.has(id)))
    }
  }

  async function delete_whiteboard_entry(entry: ImportWhiteboardEntry) {
    if (applying_item_ids_ref.current.has(entry.item.id)) {
      return
    }
    applying_item_ids_ref.current.add(entry.item.id)
    setApplyingItemIds(current => [...current, entry.item.id])
    try {
      const result = await requestAction('deleteItemRecursive', entry.item.id)
      const deleted_ids = new Set(result.deleted_ids)
      setEntries(current => current.filter(item => !deleted_ids.has(item.item.id)))
      setDropNotice(null)
    } catch (delete_error) {
      console.error('删除白板项目失败', delete_error)
      setDropNotice(`删除失败：${error_message(delete_error)}`)
    } finally {
      applying_item_ids_ref.current.delete(entry.item.id)
      setApplyingItemIds(current => current.filter(id => id !== entry.item.id))
    }
  }

  async function delete_selected_whiteboard_entries() {
    const actionable = selected_entries.filter(
      entry => !applying_item_ids_ref.current.has(entry.item.id),
    )
    if (actionable.length === 0) {
      return
    }
    const message = actionable.some(entry => entry.item.children.length > 0)
      ? '选中的白板项目中含有子项目，删除会删掉所有的子项目，你确定吗？'
      : `确定删除选中的 ${actionable.length} 个白板项目吗？`
    const confirmed = await appConfirm(message, {
      title: '批量删除',
      confirmLabel: '删除',
      tone: 'danger',
    })
    if (!confirmed) {
      return
    }
    const ids = actionable.map(entry => entry.item.id)
    for (const id of ids) {
      applying_item_ids_ref.current.add(id)
    }
    setApplyingItemIds(current => [...new Set([...current, ...ids])])
    const deleted_ids = new Set<ItemID>()
    try {
      for (const entry of actionable) {
        const result = await requestAction('deleteItemRecursive', entry.item.id)
        for (const deleted_id of result.deleted_ids) {
          deleted_ids.add(deleted_id)
        }
      }
      setDropNotice(null)
    } catch (delete_error) {
      console.error('批量删除白板项目失败', delete_error)
      await appAlert('批量删除失败')
    } finally {
      if (deleted_ids.size > 0) {
        setEntries(current => current.filter(item => !deleted_ids.has(item.item.id)))
      }
      for (const id of ids) {
        applying_item_ids_ref.current.delete(id)
      }
      const id_set = new Set(ids)
      setApplyingItemIds(current => current.filter(id => !id_set.has(id)))
    }
  }

  async function update_selected_items_tags(
    new_items: Pick<ContentItemView, 'id' | 'tags'>[],
  ): Promise<boolean> {
    try {
      const whiteboard_tag_id = await get_whiteboard_tag_id()
      const next_tags_by_id = new Map(new_items.map(item => [
        item.id,
        [...new Set(item_tag_ids(item))],
      ]))
      for (const [id, next_tags] of next_tags_by_id.entries()) {
        const current_entry = entries.find(entry => entry.item.id === id)
        const still_on_whiteboard = next_tags.includes(whiteboard_tag_id)
        await requestAction('updateItem', {
          id,
          data: still_on_whiteboard || current_entry === undefined
            ? { tags: next_tags }
            : {
                tags: next_tags,
                attributes: withoutImportWhiteboardPosition(current_entry.item.attributes),
              },
        }, current_entry?.item)
      }
      setEntries(current => current.flatMap(entry => {
        const next_tags = next_tags_by_id.get(entry.item.id)
        if (next_tags === undefined) {
          return [entry]
        }
        if (!next_tags.includes(whiteboard_tag_id)) {
          return []
        }
        return [entry]
      }))
      return true
    } catch (error) {
      console.error('更新标签失败', error)
      await appAlert('更新标签失败')
      return false
    }
  }

  useEffect(() => {
    if (update_selected_items_tags_ref !== undefined) {
      update_selected_items_tags_ref.current = update_selected_items_tags
    }
  })

  useEffect(() => {
    return () => {
      if (update_selected_items_tags_ref !== undefined) {
        update_selected_items_tags_ref.current = null
      }
    }
  }, [update_selected_items_tags_ref])

  function remove_local_node(node_id: string) {
    setLocalNodes(current => current.filter(node => node.id !== node_id))
  }

  function option_at_point(client_x: number, client_y: number): ItemID | null {
    for (const element of document.elementsFromPoint(client_x, client_y)) {
      if (!(element instanceof Element)) {
        continue
      }
      const option_element = element.closest<HTMLElement>('[data-import-option-id]')
      if (option_element === null || option_element === undefined) {
        continue
      }
      const raw_id = option_element.dataset.importOptionId
      if (raw_id === undefined) {
        continue
      }
      const id = Number(raw_id)
      if (Number.isSafeInteger(id) && id > 0) {
        return id as ItemID
      }
    }
    return null
  }

  function begin_option_drag(
    event: ReactPointerEvent<HTMLElement>,
    id: ItemID,
    start: ImportWhiteboardPosition,
  ) {
    if (event.button !== 0) {
      return
    }
    if (
      event.target instanceof Element
      && event.target.closest('button, input, select, textarea, a') !== null
    ) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag_ref.current = {
      kind: 'option',
      id,
      pointer_id: event.pointerId,
      start_client_x: event.clientX,
      start_client_y: event.clientY,
      start_x: start.x,
      start_y: start.y,
      current_x: start.x,
      current_y: start.y,
      moved: false,
    }
    setDragView({ kind: 'option', id, x: start.x, y: start.y, hovered_option_id: null })
  }

  function begin_item_drag(
    event: ReactPointerEvent<HTMLElement>,
    entry: ImportWhiteboardEntry,
  ) {
    if (event.button !== 0 || applying_item_ids_ref.current.has(entry.item.id)) {
      return
    }
    if (
      event.target instanceof Element
      && event.target.closest('button, input, select, textarea, a') !== null
    ) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)

    const modifier_kind: 'toggle' | 'add' | 'none' = (event.metaKey || event.ctrlKey)
      ? 'toggle'
      : event.shiftKey
        ? 'add'
        : 'none'
    const already_selected = selected_id_set.has(entry.item.id)
    let group_entries: ImportWhiteboardEntry[]
    if (already_selected) {
      group_entries = selected_entries.filter(
        candidate => !applying_item_ids_ref.current.has(candidate.item.id),
      )
      if (group_entries.length === 0) {
        group_entries = [entry]
      }
    } else if (modifier_kind !== 'none') {
      const existing = selected_entries.filter(
        candidate => !applying_item_ids_ref.current.has(candidate.item.id),
      )
      group_entries = [...existing, entry]
    } else {
      setSelectedItemIds([entry.item.id])
      group_entries = [entry]
    }

    const drag_items = group_entries.map(candidate => ({
      id: candidate.item.id,
      start_x: candidate.x,
      start_y: candidate.y,
    }))
    drag_ref.current = {
      kind: 'item',
      anchor_id: entry.item.id,
      pointer_id: event.pointerId,
      start_client_x: event.clientX,
      start_client_y: event.clientY,
      modifier_kind,
      items: drag_items,
      dx: 0,
      dy: 0,
      moved: false,
    }
    setDragView({
      kind: 'item',
      positions: new Map(
        drag_items.map(candidate => [
          candidate.id,
          { x: candidate.start_x, y: candidate.start_y },
        ]),
      ),
      hovered_option_id: null,
    })
  }

  function move_node_drag(event: ReactPointerEvent<HTMLElement>) {
    const drag = drag_ref.current
    if (drag === null || drag.pointer_id !== event.pointerId) {
      return
    }
    const moved = drag.moved || Math.hypot(
      event.clientX - drag.start_client_x,
      event.clientY - drag.start_client_y,
    ) >= DRAG_MOVE_THRESHOLD_PX

    if (drag.kind === 'option') {
      const x = Math.max(0, drag.start_x + event.clientX - drag.start_client_x)
      const y = Math.max(0, drag.start_y + event.clientY - drag.start_client_y)
      drag.current_x = x
      drag.current_y = y
      drag.moved = moved
      setDragView({
        kind: 'option',
        id: drag.id,
        x,
        y,
        hovered_option_id: null,
      })
      return
    }

    if (moved && !drag.moved && drag.modifier_kind !== 'none') {
      setSelectedItemIds(current => (
        current.includes(drag.anchor_id) ? current : [...current, drag.anchor_id]
      ))
    }
    drag.moved = moved
    const min_dx = -Math.min(...drag.items.map(candidate => candidate.start_x))
    const min_dy = -Math.min(...drag.items.map(candidate => candidate.start_y))
    const dx = Math.max(min_dx, event.clientX - drag.start_client_x)
    const dy = Math.max(min_dy, event.clientY - drag.start_client_y)
    drag.dx = dx
    drag.dy = dy
    const hovered_option_id = moved
      ? option_at_point(event.clientX, event.clientY)
      : null
    setDragView({
      kind: 'item',
      positions: new Map(
        drag.items.map(candidate => [
          candidate.id,
          { x: candidate.start_x + dx, y: candidate.start_y + dy },
        ]),
      ),
      hovered_option_id,
    })
  }

  function release_drag_pointer(event: ReactPointerEvent<HTMLElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function cancel_node_drag(event: ReactPointerEvent<HTMLElement>) {
    const drag = drag_ref.current
    if (drag === null || drag.pointer_id !== event.pointerId) {
      return
    }
    drag_ref.current = null
    setDragView(null)
    release_drag_pointer(event)
  }

  function end_node_drag(event: ReactPointerEvent<HTMLElement>) {
    const drag = drag_ref.current
    if (drag === null || drag.pointer_id !== event.pointerId) {
      return
    }
    drag_ref.current = null
    setDragView(null)
    release_drag_pointer(event)
    if (!drag.moved) {
      if (drag.kind === 'option') {
        setOptionsInitialEditId(drag.id)
        setOptionsOpen(true)
        return
      }
      if (drag.kind === 'item') {
        if (drag.modifier_kind === 'toggle') {
          setSelectedItemIds(current => (
            current.includes(drag.anchor_id)
              ? current.filter(id => id !== drag.anchor_id)
              : [...current, drag.anchor_id]
          ))
        } else if (drag.modifier_kind === 'add') {
          setSelectedItemIds(current => (
            current.includes(drag.anchor_id)
              ? current
              : [...current, drag.anchor_id]
          ))
        } else {
          setSelectedItemIds([drag.anchor_id])
        }
      }
      return
    }

    if (drag.kind === 'option') {
      const option = options.find(candidate => candidate.id === drag.id)
      if (option === undefined) {
        return
      }
      void setOptionPosition(option, {
        x: drag.current_x,
        y: drag.current_y,
      }).catch(error => {
        console.error('保存上传选项位置失败', error)
        setDropNotice(`保存上传选项位置失败：${error_message(error)}`)
      })
      return
    }

    const entry_by_id = new Map(entries.map(candidate => [candidate.item.id, candidate]))
    const target_id = option_at_point(event.clientX, event.clientY)
    const target_option = target_id === null
      ? null
      : options.find(option => option.id === target_id) ?? null
    void (async () => {
      try {
        if (target_option !== null) {
          for (const moved_item of drag.items) {
            const entry = entry_by_id.get(moved_item.id)
            if (entry === undefined) {
              continue
            }
            if (await import_option_rejects_whiteboard_item(target_option, entry.item)) {
              setDropNotice(
                `上传选项「${target_option.name}」${import_option_accept_limit_text(target_option)}，未应用到「${entry.item.title}」。`,
              )
              return
            }
          }
        }
        const moved_results = await Promise.all(
          drag.items.map(async moved_item => {
            const entry = entry_by_id.get(moved_item.id)
            if (entry === undefined) {
              return null
            }
            return persist_whiteboard_entry_position(entry, {
              x: moved_item.start_x + drag.dx,
              y: moved_item.start_y + drag.dy,
            })
          }),
        )
        const moved_entries = moved_results.filter(
          (candidate): candidate is ImportWhiteboardEntry => candidate !== null,
        )
        if (moved_entries.length > 0 && target_option !== null) {
          await apply_option_to_whiteboard_entries(moved_entries, target_option)
        }
      } catch (acceptance_error) {
        console.error('校验上传选项失败', acceptance_error)
        setDropNotice(`校验上传选项失败：${error_message(acceptance_error)}`)
      }
    })()
  }

  useEffect(() => {
    if (pending_drop === null) {
      return
    }
    const board = board_ref.current
    if (board === null) {
      return
    }
    const option_id = pending_drop.option_id
    const target_option = option_id === null
      ? null
      : options.find(option => option.id === option_id) ?? null
    if (option_id !== null && target_option === null) {
      setDropNotice('这个上传选项已经不存在，未上传。')
      on_pending_drop_consumed()
      return
    }
    if (pending_drop.sources.length === 0) {
      setDropNotice('没有找到可以导入的文件。')
      on_pending_drop_consumed()
      return
    }
    if (
      target_option !== null
      && pending_drop.sources.some(source => !importOptionAcceptsDropSource(target_option, source))
    ) {
      setDropNotice(
        `上传选项「${target_option.name}」${import_option_accept_limit_text(target_option)}，已放弃上传。`,
      )
      on_pending_drop_consumed()
      return
    }

    const rect = board.getBoundingClientRect()
    const max_x = Math.max(NODE_EDGE_PADDING_PX, board.clientWidth - NODE_WIDTH_PX - NODE_EDGE_PADDING_PX)
    const max_y = Math.max(NODE_EDGE_PADDING_PX, board.clientHeight - 150)
    let anchor_x = clamp(pending_drop.point.x - rect.left, NODE_EDGE_PADDING_PX, max_x)
    let anchor_y = clamp(pending_drop.point.y - rect.top, NODE_EDGE_PADDING_PX, max_y)
    const viewport = scroll_ref.current?.getBoundingClientRect()
    if (viewport && (pending_drop.point.x < viewport.left || pending_drop.point.x > viewport.right ||
        pending_drop.point.y < viewport.top || pending_drop.point.y > viewport.bottom)) {
      anchor_x = clamp(viewport.left - rect.left + (viewport.width - NODE_WIDTH_PX) / 2, NODE_EDGE_PADDING_PX, max_x)
      anchor_y = clamp(viewport.top - rect.top + viewport.height / 3, NODE_EDGE_PADDING_PX, max_y)
    }
    if (target_option !== null && option_id !== null) {
      const option_element = board.querySelector<HTMLElement>(
        `[data-import-option-id="${option_id}"]`,
      )
      if (option_element !== null) {
        const option_rect = option_element.getBoundingClientRect()
        const option_left = option_rect.left - rect.left
        const option_right = option_rect.right - rect.left
        const option_top = option_rect.top - rect.top
        const option_bottom = option_rect.bottom - rect.top
        const side_gap = 20
        if (option_right + side_gap <= max_x) {
          anchor_x = option_right + side_gap
          anchor_y = option_top
        } else if (option_left - side_gap - NODE_WIDTH_PX >= NODE_EDGE_PADDING_PX) {
          anchor_x = option_left - side_gap - NODE_WIDTH_PX
          anchor_y = option_top
        } else {
          anchor_x = clamp(option_left, NODE_EDGE_PADDING_PX, max_x)
          anchor_y = clamp(option_bottom + side_gap, NODE_EDGE_PADDING_PX, max_y)
        }
      }
    }
    const new_nodes: LocalUploadNode[] = pending_drop.sources.map((source, index) => ({
      id: create_node_id(),
      source,
      x: clamp(
        anchor_x + (target_option === null ? index * DROP_CASCADE_PX : 0),
        NODE_EDGE_PADDING_PX,
        max_x,
      ),
      y: clamp(anchor_y + index * DROP_CASCADE_PX, NODE_EDGE_PADDING_PX, max_y),
      status: 'uploading',
      progress: { done: 0, total: source.files.length },
      error: null,
      upload_option: target_option,
    }))
    setDropNotice(null)
    setLocalNodes(current => [...current, ...new_nodes])
    on_pending_drop_consumed()
    for (const node of new_nodes) {
      void start_upload(node, target_option)
    }
  }, [pending_drop, options, on_pending_drop_consumed])

  async function save_option(
    existing: ImportUploadOption | null,
    name: string,
    steps: ReturnType<typeof to_complete_steps>,
    rule: ImportOptionRuleSettings,
  ) {
    if (existing === null) {
      await createOption(name, steps, defaultImportWhiteboardPosition(options.length), rule)
    } else {
      await updateOption(existing, name, steps, rule)
    }
  }

  const board_has_content = entries.length > 0 || local_nodes.length > 0
  const menu_item = item_menu_entry?.item ?? null
  const menu_has_related_tags = (
    menu_item !== null
    && library_tag_info !== null
    && hasRelatedTag(item_tag_ids(menu_item), library_tag_info.related_tag_ids)
  )
  const menu_download_label = menu_item === null ? null : get_download_label(menu_item)

  function open_import_item_menu(entry: ImportWhiteboardEntry, anchor: MenuAnchor) {
    setSelectedItemIds(current => (
      current.length === 1 && current[0] === entry.item.id
        ? current
        : [entry.item.id]
    ))
    setItemMenuState({ item_id: entry.item.id, anchor })
  }

  function open_import_item(item: Item) {
    if (
      library_tag_info !== null
      && resolveCoverShower(item, library_tag_info, 'grid') === 'gallery'
    ) {
      onOpenGalleryItems(item)
      return
    }
    const node = board_ref.current?.querySelector<HTMLElement>(
      `[data-import-item-id="${item.id}"]`,
    )
    const preview = node?.querySelector<HTMLElement>(
      '.import-node-preview img, .import-node-preview',
    )
    if (preview === null || preview === undefined) {
      return
    }
    const rect = preview.getBoundingClientRect()
    onOpenItem(item, {
      from: {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      },
      thumbBlobUrl: item.cover === null ? '' : blobUrl(item.cover.blob_id),
    })
  }

  function reload_after_item_action(action: () => void | Promise<void>) {
    void (async () => {
      try {
        await action()
      } catch (error) {
        console.error('操作白板项目失败', error)
      } finally {
        await reload_whiteboard()
      }
    })()
  }

  return (
    <main className="import-view">
      <div className="import-shell">
        <header className="import-top-bar">
          <div className="import-top-bar-main">
            <h1 className="import-title">导入</h1>
            <p className="import-description">
              拖入文件或复制文件后粘贴；空白处拖动可框选项目，拖到上传选项上执行上传选项。
            </p>
          </div>
          <div className="import-top-bar-actions">
            {selected_entries.length > 0 && (
              <>
                <span className="import-selection-count">
                  已选 {selected_entries.length} 项
                </span>
                {selected_entries.length < entries.length && (
                  <button
                    type="button"
                    className="import-selection-btn"
                    onClick={() => setSelectedItemIds(entries.map(entry => entry.item.id))}
                  >全选</button>
                )}
                <button
                  type="button"
                  className="import-selection-btn"
                  onClick={() => setSelectedItemIds([])}
                >取消选择</button>
                <button
                  type="button"
                  className="main-top-bar-batch-delete"
                  onClick={() => { void delete_selected_whiteboard_entries() }}
                >批量删除</button>
              </>
            )}
            <label
              className="import-upload-concurrency"
              title="拖入文件时同时上传的文件数"
            >
              <span>上传并发：</span>
              <TicksSlider
                ticks={IMPORT_UPLOAD_CONCURRENCY_TICKS}
                value={upload_concurrency}
                onChange={change_upload_concurrency}
                ariaLabel="上传并发"
                trackWidth={IMPORT_UPLOAD_CONCURRENCY_TRACK_WIDTH_PX}
              />
            </label>
            <button
              type="button"
              className="import-options-open"
              onClick={() => {
                setOptionsInitialEditId(null)
                setOptionsOpen(true)
              }}
            >
              管理上传选项
              {!options_loading && options.length > 0 && <span>{options.length}</span>}
            </button>
          </div>
        </header>
        {drop_notice !== null && <div className="import-drop-notice" role="status">{drop_notice}</div>}
        <div className="import-board-scroll" ref={scroll_ref}>
          <div className="import-board" ref={board_ref}>
            {marquee_box !== null && (
              <div
                className="selection-marquee"
                aria-hidden="true"
                style={{
                  left: marquee_box.left,
                  top: marquee_box.top,
                  width: marquee_box.width,
                  height: marquee_box.height,
                }}
              />
            )}
            {whiteboard_loading && (
              <div className="import-board-message" role="status">正在加载白板…</div>
            )}
            {whiteboard_error !== null && (
              <div className="import-board-message is-error" role="alert">
                {whiteboard_error}
                <button
                  type="button"
                  className="import-text-button"
                  onClick={() => { void reload_whiteboard() }}
                >重试</button>
              </div>
            )}
            {!whiteboard_loading && whiteboard_error === null && !board_has_content && (
              <div className="import-empty">
                <div className="import-empty-title">把文件或文件夹拖到这里</div>
                <div>拖到空白处直接上传，拖到上传选项上执行对应选项。</div>
              </div>
            )}
            {entries.map(entry => {
              const dragged_position = drag_view?.kind === 'item'
                ? drag_view.positions.get(entry.item.id)
                : undefined
              const dragging = dragged_position !== undefined
              const x = dragged_position?.x ?? entry.x
              const y = dragged_position?.y ?? entry.y
              const is_busy = applying_item_ids.includes(entry.item.id)
              return (
                <WhiteboardItemNodeView
                  key={entry.item.id}
                  entry={entry}
                  x={x}
                  y={y}
                  is_selected={selected_id_set.has(entry.item.id)}
                  is_dragging={dragging}
                  is_busy={is_busy}
                  on_context_menu={anchor => open_import_item_menu(entry, anchor)}
                  on_double_click={() => open_import_item(entry.item)}
                  on_delete={() => { void delete_whiteboard_entry(entry) }}
                  on_pointer_down={event => begin_item_drag(event, entry)}
                  on_pointer_move={move_node_drag}
                  on_pointer_up={end_node_drag}
                  on_pointer_cancel={cancel_node_drag}
                />
              )
            })}
            {local_nodes.map(node => (
              <LocalUploadNodeView
                key={node.id}
                node={node}
                on_retry={() => { void start_upload(node, node.upload_option) }}
                on_remove={() => remove_local_node(node.id)}
                on_absorb_finished={() => remove_local_node(node.id)}
              />
            ))}
            {options.map((option, index) => {
              const base_position = option.position ?? defaultImportWhiteboardPosition(index)
              const dragging = drag_view?.kind === 'option' && drag_view.id === option.id
              const x = dragging ? drag_view.x : base_position.x
              const y = dragging ? drag_view.y : base_position.y
              const absorbing = local_nodes.some(node => (
                node.status === 'absorbing' && node.upload_option?.id === option.id
              ))
              return (
                <UploadOptionNodeView
                  key={option.id}
                  option={option}
                  x={x}
                  y={y}
                  is_hovered={
                    drag_view?.hovered_option_id === option.id
                    || dragging_option_id === option.id
                    || absorbing
                  }
                  is_dragging={dragging}
                  on_pointer_down={event => begin_option_drag(event, option.id, base_position)}
                  on_pointer_move={move_node_drag}
                  on_pointer_up={end_node_drag}
                  on_pointer_cancel={cancel_node_drag}
                />
              )
            })}
          </div>
        </div>
      </div>
      {options_open && (
        <ImportOptionsPanel
          options={options}
          loading={options_loading}
          error={options_error}
          initial_edit_option_id={options_initial_edit_id}
          on_close={() => {
            setOptionsOpen(false)
            setOptionsInitialEditId(null)
          }}
          on_save={save_option}
          on_delete={deleteOption}
          on_reload={() => { void reload_options() }}
        />
      )}
      {item_menu_state !== null && item_menu_entry !== null && menu_item !== null && (
        <ItemMenu
          anchor={item_menu_state.anchor}
          item_role={menu_item.role}
          viewed_at={viewedAt(menu_item.attributes)}
          item_id={menu_item.id}
          item_title={menu_item.title}
          has_children={menu_item.children.length > 0}
          download_label={menu_download_label}
          dates={menu_item}
          quick_tags={quick_tags}
          item_tags={item_tag_ids(menu_item)}
          has_related_tags={menu_has_related_tags}
          on_open={() => open_import_item(menu_item)}
          on_open_related_items={() => onOpenRelatedItems(menu_item)}
          on_browse_children={() => useItemChildrenWindowStore.getState().open_window(menu_item, quick_tags)}
          on_toggle_tag={async tag => {
            await onToggleItemTag(menu_item, tag)
            await reload_whiteboard()
          }}
          on_download={point => {
            if (menu_download_label === '导出') {
              useTarDownloadStore.getState().start(menu_item, point)
            } else {
              download_single_item(menu_item)
            }
          }}
          on_rename={point => setMenuRenameState({ entry: item_menu_entry, point })}
          on_setup_book_texture={() => onSetupBookTexture(menu_item)}
          on_set_viewed={point => setMenuViewedState({ entry: item_menu_entry, point })}
          on_view_raw_data={() => setRawDataItem(menu_item)}
          on_delete={(point, message) => setMenuDeleteState({ entry: item_menu_entry, point, message })}
          on_close={() => setItemMenuState(null)}
        />
      )}
      {menu_rename_state !== null && (
        <ItemRenamePopover
          item={menu_rename_state.entry.item}
          point={menu_rename_state.point}
          on_cancel={() => setMenuRenameState(null)}
          on_submit={title => {
            const entry = menu_rename_state.entry
            setMenuRenameState(null)
            reload_after_item_action(() => onRenameItem(entry.item, title))
          }}
        />
      )}
      {menu_delete_state !== null && (
        <ItemDeleteConfirmPopover
          point={menu_delete_state.point}
          message={menu_delete_state.message}
          on_cancel={() => setMenuDeleteState(null)}
          on_confirm={() => {
            const entry = menu_delete_state.entry
            setMenuDeleteState(null)
            void delete_whiteboard_entry(entry)
          }}
        />
      )}
      {menu_viewed_state !== null && (
        <ItemViewedAtPopover
          item={menu_viewed_state.entry.item}
          point={menu_viewed_state.point}
          on_cancel={() => setMenuViewedState(null)}
          on_submit={viewed_at => {
            const entry = menu_viewed_state.entry
            setMenuViewedState(null)
            reload_after_item_action(() => onSetViewed(entry.item, viewed_at))
          }}
        />
      )}
      {raw_data_item !== null && (
        <ItemRawDataDialog
          item={raw_data_item}
          on_close={() => setRawDataItem(null)}
        />
      )}
    </main>
  )
}
