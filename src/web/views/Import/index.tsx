import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { TagID } from 'server/core/Tag'
import { describe_bulk_step } from '../BulkTransform/bulk-transform'
import {
  BulkStepRow,
  create_step_draft,
  get_step_drafts_error,
  to_complete_steps,
  type BulkStepDraft,
} from '../BulkTransform/BulkStepEditor'
import type { ImportDropPayload, ImportDropSource } from './import-drop'
import { is_image_file } from './import-drop'
import { getImportOptionTagIds, type ImportUploadOption } from './import-option-data'
import { upload_import_source, type ImportUploadProgress } from './import-upload'
import { useImportOptions } from './useImportOptions'
import './index.scss'

const NODE_WIDTH_PX = 188
const GUIDE_WIDTH_PX = 250
const GUIDE_GAP_PX = 14
const NODE_EDGE_PADDING_PX = 12
const DROP_CASCADE_PX = 22

type ImportNodeStatus = 'idle' | 'uploading' | 'success' | 'error'

type ImportBoardNode = {
  id: string
  source: ImportDropSource
  x: number
  y: number
  status: ImportNodeStatus
  progress: ImportUploadProgress | null
  error: string | null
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
  return option.steps.map(describe_bulk_step).join('；')
}

function ImportNode({
  node,
  guide_on_left,
  options,
  options_loading,
  options_error,
  on_start_upload,
  on_remove,
  on_open_options,
  on_pointer_down,
  on_pointer_move,
  on_pointer_up,
}: {
  node: ImportBoardNode
  guide_on_left: boolean
  options: ImportUploadOption[]
  options_loading: boolean
  options_error: string | null
  on_start_upload: (option: ImportUploadOption | null) => void
  on_remove: () => void
  on_open_options: () => void
  on_pointer_down: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_move: (event: ReactPointerEvent<HTMLElement>) => void
  on_pointer_up: (event: ReactPointerEvent<HTMLElement>) => void
}) {
  const preview_url = use_object_url(preview_file_for_source(node.source))
  const is_folder = node.source.kind === 'folder'
  const uploading = node.status === 'uploading'
  const succeeded = node.status === 'success'

  return (
    <article
      className={`import-node import-node-${node.source.kind}${guide_on_left ? ' is-guide-left' : ''}`}
      style={{ left: node.x, top: node.y, width: NODE_WIDTH_PX }}
      onPointerDown={on_pointer_down}
      onPointerMove={on_pointer_move}
      onPointerUp={on_pointer_up}
      onPointerCancel={on_pointer_up}
    >
      <div className="import-node-card" title="按住拖动改变位置">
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

      <aside
        className="import-wizard"
        aria-label={`${node.source.name} 的导入向导`}
      >
        {succeeded
          ? (
            <div className="import-wizard-done">
              <strong>上传完成</strong>
              <span>{is_folder ? `已创建父项目和 ${node.source.files.length} 个子项目` : '已创建 1 个 Item'}</span>
              <button type="button" className="import-wizard-link" onClick={on_remove}>移出白板</button>
            </div>
          )
          : uploading
            ? (
              <div className="import-wizard-uploading">
                <strong>正在上传…</strong>
                <span>
                  {node.progress === null || node.progress.total === 0
                    ? '请稍候'
                    : `${node.progress.done} / ${node.progress.total}`}
                </span>
              </div>
            )
            : (
              <>
                <div className="import-wizard-title">要怎么做？</div>
                <div className="import-wizard-options">
                  <button
                    type="button"
                    className="import-option-button is-builtin"
                    disabled={uploading}
                    onClick={() => on_start_upload(null)}
                  >
                    普通上传
                    <small>不加标签</small>
                  </button>
                  {options.map(option => (
                    <button
                      key={option.id}
                      type="button"
                      className="import-option-button"
                      title={option_summary(option)}
                      disabled={uploading}
                      onClick={() => on_start_upload(option)}
                    >
                      {option.name}
                    </button>
                  ))}
                </div>
                {options_loading && <div className="import-wizard-note">正在加载上传选项…</div>}
                {!options_loading && options_error !== null && (
                  <div className="import-wizard-error">{options_error}</div>
                )}
                {!options_loading && options_error === null && options.length === 0 && (
                  <div className="import-wizard-note">还没有自定义上传选项。</div>
                )}
                {node.status === 'error' && (
                  <div className="import-wizard-error" role="alert">
                    上传失败：{node.error}
                  </div>
                )}
                <div className="import-wizard-actions">
                  <button type="button" className="import-wizard-link" onClick={on_open_options}>
                    管理上传选项…
                  </button>
                  <button type="button" className="import-wizard-link" disabled={uploading} onClick={on_remove}>
                    移出白板
                  </button>
                </div>
              </>
            )}
      </aside>
    </article>
  )
}

type OptionEditorState = {
  option: ImportUploadOption | null
  name: string
  steps: BulkStepDraft[]
}

function ImportOptionsPanel({
  options,
  loading,
  error,
  on_close,
  on_save,
  on_delete,
  on_reload,
}: {
  options: ImportUploadOption[]
  loading: boolean
  error: string | null
  on_close: () => void
  on_save: (option: ImportUploadOption | null, name: string, steps: ReturnType<typeof to_complete_steps>) => Promise<void>
  on_delete: (option: ImportUploadOption) => Promise<void>
  on_reload: () => void
}) {
  const [editor, setEditor] = useState<OptionEditorState | null>(null)
  const [saving, setSaving] = useState(false)
  const [save_error, setSaveError] = useState<string | null>(null)
  const next_step_id_ref = useRef(1)

  function open_create() {
    const first_step = create_step_draft(1, 'append')
    next_step_id_ref.current = first_step.id + 1
    setSaveError(null)
    setEditor({
      option: null,
      name: '',
      steps: [first_step],
    })
  }

  function open_edit(option: ImportUploadOption) {
    // Step IDs are only React keys. Re-number them on load so options saved
    // before the ID collision fix still edit one step at a time.
    const steps = option.steps.map((step, index) => ({ ...step, id: index + 1 }))
    next_step_id_ref.current = steps.length + 1
    setSaveError(null)
    setEditor({
      option,
      name: option.name,
      steps,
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
    setSaving(true)
    setSaveError(null)
    try {
      await on_save(editor.option, name, to_complete_steps(editor.steps))
      setEditor(null)
    } catch (save_error_value) {
      console.error('保存上传选项失败', save_error_value)
      setSaveError(`保存失败：${error_message(save_error_value)}`)
    } finally {
      setSaving(false)
    }
  }

  async function remove_option(option: ImportUploadOption) {
    if (!window.confirm(`删除上传选项「${option.name}」？`)) {
      return
    }
    try {
      await on_delete(option)
    } catch (delete_error) {
      console.error('删除上传选项失败', delete_error)
      window.alert(`删除上传选项失败：${error_message(delete_error)}`)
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
                  上传选项由 MyRepository 中带 <code>sys/repository_import_options</code> 标签的 Item 保存。
                </p>
                {error !== null && (
                  <div className="import-options-error">
                    {error}
                    <button type="button" className="import-wizard-link" onClick={on_reload}>重试</button>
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
                    ? <p className="import-options-note">还没有自定义上传选项。可以使用向导里的「普通上传」。</p>
                    : (
                      <ul className="import-options-list">
                        {options.map(option => (
                          <li key={option.id} className="import-options-item">
                            <div className="import-options-item-main">
                              <strong>{option.name}</strong>
                              <span>{option_summary(option) || '未配置标签步骤'}</span>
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
                <div className="import-option-steps-head">标签步骤</div>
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
                {save_error !== null && <div className="import-options-error" role="alert">{save_error}</div>}
                <div className="import-options-actions">
                  <button type="button" className="import-options-cancel" disabled={saving} onClick={() => { setEditor(null); setSaveError(null) }}>取消</button>
                  <button type="button" className="import-options-save" disabled={saving} onClick={() => { void save() }}>{saving ? '保存中…' : '保存上传选项'}</button>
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
  on_pending_drop_consumed,
}: {
  pending_drop: ImportDropPayload | null
  on_pending_drop_consumed: () => void
}) {
  const [nodes, setNodes] = useState<ImportBoardNode[]>([])
  const [options_open, setOptionsOpen] = useState(false)
  const [board_width, setBoardWidth] = useState(0)
  const [drop_notice, setDropNotice] = useState<string | null>(null)
  const board_ref = useRef<HTMLDivElement>(null)
  const drag_ref = useRef<{
    id: string
    pointer_id: number
    start_client_x: number
    start_client_y: number
    start_x: number
    start_y: number
  } | null>(null)
  const uploading_ids_ref = useRef(new Set<string>())
  const {
    options,
    loading: options_loading,
    error: options_error,
    reload: reload_options,
    createOption,
    updateOption,
    deleteOption,
  } = useImportOptions()

  useEffect(() => {
    const board = board_ref.current
    if (board === null) {
      return
    }
    const update = () => setBoardWidth(board.clientWidth)
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(board)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (pending_drop === null) {
      return
    }
    const board = board_ref.current
    if (board === null) {
      return
    }
    const rect = board.getBoundingClientRect()
    const max_x = Math.max(NODE_EDGE_PADDING_PX, board.clientWidth - NODE_WIDTH_PX - NODE_EDGE_PADDING_PX)
    const max_y = Math.max(NODE_EDGE_PADDING_PX, board.clientHeight - 150)
    const anchor_x = clamp(pending_drop.point.x - rect.left, NODE_EDGE_PADDING_PX, max_x)
    const anchor_y = clamp(pending_drop.point.y - rect.top, NODE_EDGE_PADDING_PX, max_y)
    if (pending_drop.sources.length === 0) {
      setDropNotice('没有找到可以导入的文件。')
    } else {
      setDropNotice(null)
    }
    setNodes(current => [
      ...current,
      ...pending_drop.sources.map((source, index) => ({
        id: create_node_id(),
        source,
        x: clamp(anchor_x + index * DROP_CASCADE_PX, NODE_EDGE_PADDING_PX, max_x),
        y: clamp(anchor_y + index * DROP_CASCADE_PX, NODE_EDGE_PADDING_PX, max_y),
        status: 'idle' as const,
        progress: null,
        error: null,
      })),
    ])
    on_pending_drop_consumed()
  }, [pending_drop, on_pending_drop_consumed])

  async function start_upload(node: ImportBoardNode, option: ImportUploadOption | null) {
    if (uploading_ids_ref.current.has(node.id)) {
      return
    }
    uploading_ids_ref.current.add(node.id)
    setNodes(current => current.map(item => item.id === node.id
      ? {
          ...item,
          status: 'uploading',
          progress: { done: 0, total: node.source.files.length },
          error: null,
        }
      : item))
    try {
      const tags: TagID[] = option === null ? [] : getImportOptionTagIds(option)
      await upload_import_source(node.source, tags, progress => {
        setNodes(current => current.map(item => item.id === node.id
          ? { ...item, progress }
          : item))
      })
      setNodes(current => current.map(item => item.id === node.id
        ? { ...item, status: 'success', progress: null, error: null }
        : item))
    } catch (upload_error) {
      console.error('导入上传失败', upload_error)
      setNodes(current => current.map(item => item.id === node.id
        ? { ...item, status: 'error', progress: null, error: error_message(upload_error) }
        : item))
    } finally {
      uploading_ids_ref.current.delete(node.id)
    }
  }

  function remove_node(node_id: string) {
    if (uploading_ids_ref.current.has(node_id)) {
      return
    }
    setNodes(current => current.filter(node => node.id !== node_id))
  }

  function start_node_drag(
    event: ReactPointerEvent<HTMLElement>,
    node: ImportBoardNode,
  ) {
    if (event.button !== 0) {
      return
    }
    const target = event.target
    if (!(target instanceof Element) || target.closest('.import-wizard') !== null) {
      return
    }
    if (target.closest('.import-node-card') === null) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag_ref.current = {
      id: node.id,
      pointer_id: event.pointerId,
      start_client_x: event.clientX,
      start_client_y: event.clientY,
      start_x: node.x,
      start_y: node.y,
    }
    setNodes(current => {
      const dragged = current.find(item => item.id === node.id)
      if (dragged === undefined) {
        return current
      }
      return [...current.filter(item => item.id !== node.id), dragged]
    })
  }

  function move_node(event: ReactPointerEvent<HTMLElement>) {
    const drag = drag_ref.current
    if (drag === null || drag.pointer_id !== event.pointerId) {
      return
    }
    setNodes(current => current.map(node => node.id === drag.id
      ? {
          ...node,
          x: Math.max(0, drag.start_x + event.clientX - drag.start_client_x),
          y: Math.max(0, drag.start_y + event.clientY - drag.start_client_y),
        }
      : node))
  }

  function end_node_drag(event: ReactPointerEvent<HTMLElement>) {
    const drag = drag_ref.current
    if (drag === null || drag.pointer_id !== event.pointerId) {
      return
    }
    drag_ref.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  async function save_option(
    existing: ImportUploadOption | null,
    name: string,
    steps: ReturnType<typeof to_complete_steps>,
  ) {
    if (existing === null) {
      await createOption(name, steps)
    } else {
      await updateOption(existing, name, steps)
    }
  }

  return (
    <main className="import-view">
      <div className="import-shell">
        <header className="import-top-bar">
          <div className="import-top-bar-main">
            <h1 className="import-title">导入</h1>
            <p className="import-description">把文件或文件夹拖到白板上的任意位置，再选择上传选项。</p>
          </div>
          <button type="button" className="import-options-open" onClick={() => setOptionsOpen(true)}>
            上传选项
            {!options_loading && options.length > 0 && <span>{options.length}</span>}
          </button>
        </header>
        {drop_notice !== null && <div className="import-drop-notice" role="status">{drop_notice}</div>}
        <div className="import-board-scroll">
          <div className="import-board" ref={board_ref}>
            {nodes.length === 0 && (
              <div className="import-empty">
                <div className="import-empty-title">把文件或文件夹拖到这里</div>
                <div>拖拽到白板上的位置，就会放在那个位置。</div>
              </div>
            )}
            {nodes.map(node => {
              const guide_on_left = board_width > 0
                && node.x + NODE_WIDTH_PX + GUIDE_GAP_PX + GUIDE_WIDTH_PX > board_width
              return (
                <ImportNode
                  key={node.id}
                  node={node}
                  guide_on_left={guide_on_left}
                  options={options}
                  options_loading={options_loading}
                  options_error={options_error}
                  on_start_upload={option => { void start_upload(node, option) }}
                  on_remove={() => remove_node(node.id)}
                  on_open_options={() => setOptionsOpen(true)}
                  on_pointer_down={event => start_node_drag(event, node)}
                  on_pointer_move={move_node}
                  on_pointer_up={end_node_drag}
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
          on_close={() => setOptionsOpen(false)}
          on_save={save_option}
          on_delete={deleteOption}
          on_reload={() => { void reload_options() }}
        />
      )}
    </main>
  )
}
