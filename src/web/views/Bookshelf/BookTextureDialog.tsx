import { useEffect, useMemo, useRef, useState } from 'react'

import { item_tag_ids } from '../../../shared/item'
import type { Item } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import { blobUrl, requestAction } from 'web/api/action'
import { withContentPolicyFilter } from 'web/content-policy'
import {
  PAGE_DIRECTION_ATTRIBUTE,
  getPageDirection,
} from 'web/utils/page-direction'
import Button from '../../components/Button'
import {
  BOOK_TEXTURE_ATTRIBUTE,
  BOOK_TEXTURE_CONFIG_VERSION,
  BOOK_TEXTURE_SPREAD_SOURCE_COUNT,
  getBookTexture,
  isBookTextureV2,
  type BookCropParams,
  type BookDirection,
  type BookTextureConfigV2,
  type CoverOnlyAssetsV2,
  type NormalizedCrop,
  type SpineDesign,
  type SpineImageLayer,
  type TextureFileRef,
  type TextureSource,
} from './book-texture'
import {
  buildRelatedMangaFilter,
  isRelatedTagName,
} from './book-texture-related'
import SpineEditor from './SpineEditor'
import SpineCropEditor from './SpineCropEditor'
import SpineLibraryDialog from './SpineLibraryDialog'
import {
  CROP_CORNERS, CROP_EDGES, initialCrop, moveFrame, resizeFrame, type CropHandle,
} from './spine-crop'
import { clone_spine_design } from './spine-library'
import { TextureDraftFiles } from './texture-draft-files'
import { useSpineDraft } from './useSpineDraft'
import { imageLayer } from './spine-layout'
import './index.scss'

type DialogStep = 'source' | 'crop'
type DialogMode = 'complete' | 'spine-no-back' | 'custom-spine' | 'no-spine'
type PickerSide = 'left' | 'right' | 'spine'
type PickerTarget = PickerSide | 'spine-replace'

function isCoverOnlyMode(mode: DialogMode): mode is 'custom-spine' | 'no-spine' {
  return mode === 'custom-spine' || mode === 'no-spine'
}

type SourceOption = {
  file_id: string
  preview_url: string
  full_url: string
  title: string
  width: number
  height: number
}

type SelectedSource = {
  key: string
  file_id: string
  preview_url: string
  width: number
  height: number
  crop: NormalizedCrop
}

type SourceGroup = {
  key: string
  kind: 'current' | 'related'
  title: string
  relation_tags: string[]
  options: SourceOption[]
}

type CropDraft = {
  index: number
  crop: NormalizedCrop
}

type CropDragKind =
  | 'center'
  | 'spine-left'
  | 'spine-right'
  | 'face-left'
  | 'face-right'

type CropDrag = {
  kind: CropDragKind
  mode: DialogMode
  start_x: number
  overlay_width: number
  center_x: number
  spine_width: number
  face_width: number
}

const FULL_CROP: NormalizedCrop = { x: 0, y: 0, width: 1, height: 1 }
const RELATED_PAGE_SIZE = 200
const FACE_WIDTH_MAX = 1
const SPINE_WIDTH_MAX = 0.3

function maxSpineWidthAtCenter(center_x: number): number {
  return Math.min(
    SPINE_WIDTH_MAX,
    center_x * 2,
    (1 - center_x) * 2,
  )
}
const SOURCE_STRIP_HEIGHT = 220
const SOURCE_PLUS_WIDTH = 84
const SOURCE_PLUS_MARGIN = 10
const CROP_MIN_FRACTION = 0.0001
const CROP_FULL_MIN_FRACTION = 0.9999
const DEFAULT_SOURCE_ASPECT = 0.7
const MIN_SOURCE_CARD_WIDTH = 40
const MIN_SOURCE_STRIP_HEIGHT = 80
const MIN_SPINE_WIDTH = 0.01
const MIN_FACE_WIDTH = 0.01
const DEFAULT_SPINE_CENTER = 0.5
const DEFAULT_SPINE_WIDTH = 0.08
const DEFAULT_FACE_WIDTH = 0.42
const PERCENT_SCALE = 100
const MODE_LABELS: Record<DialogMode, string> = {
  complete: '完整封面',
  'spine-no-back': '有书脊但缺失背面',
  'custom-spine': '自定义书脊',
  'no-spine': '没有书脊',
}

let source_key_seed = 0
function nextSourceKey(): string {
  source_key_seed += 1
  return `source-${source_key_seed}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function load_image_size(url: string): Promise<{ width: number, height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({
      width: image.naturalWidth,
      height: image.naturalHeight,
    })
    image.onerror = reject
    image.src = url
  })
}

function getInitialDirection(item: Item): BookDirection {
  const page_direction = getPageDirection(item)
  if (page_direction !== null) {
    return page_direction
  }
  const raw = item.attributes[BOOK_TEXTURE_ATTRIBUTE]
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      (parsed as { direction?: unknown }).direction === 'ltr'
    ) {
      return 'ltr'
    }
  } catch {
    // 忽略旧方向字段
  }
  return 'rtl'
}

function getSourceOptionsFromItems(candidates: Item[]): SourceOption[] {
  return candidates.flatMap(candidate => {
    const file_id = candidate.blob_id
    if (file_id === null) {
      return []
    }
    return [{
      file_id,
      preview_url: candidate.cover === null
        ? blobUrl(file_id)
        : blobUrl(candidate.cover.blob_id),
      full_url: blobUrl(file_id),
      title: candidate.title,
      width: candidate.blob?.width ?? 0,
      height: candidate.blob?.height ?? 0,
    }]
  })
}

function getSourceOptions(item: Item, children: Item[]): SourceOption[] {
  return getSourceOptionsFromItems(children.length > 0 ? children : [item])
}

function ScissorsIcon() {
  return (
    <svg
      className="book-texture-scissors-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.12 8.12 20 20" />
      <path d="M14.47 14.48 20 20" />
      <path d="M8.12 15.88 20 4" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 14h10l1-14" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  )
}

function cropIsFull(crop: NormalizedCrop): boolean {
  return (
    crop.x <= CROP_MIN_FRACTION &&
    crop.y <= CROP_MIN_FRACTION &&
    crop.width >= CROP_FULL_MIN_FRACTION &&
    crop.height >= CROP_FULL_MIN_FRACTION
  )
}

function sourceAspect(source: SelectedSource): number {
  const width = source.width * source.crop.width
  const height = source.height * source.crop.height
  if (!(width > 0) || !(height > 0)) {
    return DEFAULT_SOURCE_ASPECT
  }
  return width / height
}

function sourceCardWidth(source: SelectedSource, strip_height: number): number {
  return Math.max(MIN_SOURCE_CARD_WIDTH, Math.round(strip_height * sourceAspect(source)))
}

function SourcePreview({
  source,
  strip_height,
  showActions,
  onEdit,
  onDelete,
}: {
  source: SelectedSource
  strip_height: number
  showActions: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const card_width = sourceCardWidth(source, strip_height)
  const image_width = source.crop.width > 0
    ? card_width / source.crop.width
    : card_width
  const image_height = source.crop.height > 0
    ? strip_height / source.crop.height
    : strip_height
  const cropped = !cropIsFull(source.crop)

  return (
    <div className="book-texture-source-card">
      <div
        className={`book-texture-source-image ${cropped ? 'is-cropped' : ''}`}
        style={{ width: `${card_width}px`, height: `${strip_height}px` }}
      >
        <img
          src={source.preview_url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          style={{
            width: `${image_width}px`,
            height: `${image_height}px`,
            left: `${-source.crop.x * image_width}px`,
            top: `${-source.crop.y * image_height}px`,
          }}
        />
      </div>
      {
        showActions && (
          <div className="book-texture-source-actions">
            <button
              type="button"
              title="裁剪这张图"
              aria-label="裁剪这张图"
              onClick={onEdit}
            ><ScissorsIcon /></button>
            <button
              type="button"
              title="删除这张图"
              aria-label="删除这张图"
              onClick={onDelete}
            ><TrashIcon /></button>
          </div>
        )
      }
    </div>
  )
}

function SourceCropEditor({
  source,
  onCancel,
  onConfirm,
}: {
  source: SelectedSource
  onCancel: () => void
  onConfirm: (crop: NormalizedCrop) => void
}) {
  const stage_ref = useRef<HTMLDivElement>(null)
  const drag_ref = useRef<{
    handle: 'move' | CropHandle
    start_x: number
    start_y: number
    start_crop: NormalizedCrop
    stage_width: number
    stage_height: number
  } | null>(null)
  const [crop, setCrop] = useState<NormalizedCrop>(source.crop)

  function onPointerDown(
    event: React.PointerEvent<HTMLElement>,
    handle: 'move' | CropHandle,
  ) {
    const stage = stage_ref.current
    if (stage === null) {
      return
    }
    const rect = stage.getBoundingClientRect()
    drag_ref.current = {
      handle,
      start_x: event.clientX,
      start_y: event.clientY,
      start_crop: crop,
      stage_width: rect.width,
      stage_height: rect.height,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }

  function onPointerMove(event: React.PointerEvent<HTMLElement>) {
    const drag = drag_ref.current
    if (drag === null) {
      return
    }
    const dx = (event.clientX - drag.start_x) / drag.stage_width
    const dy = (event.clientY - drag.start_y) / drag.stage_height
    const start = drag.start_crop
    const delta = { x: dx, y: dy }
    const next = drag.handle === 'move'
      ? moveFrame(start, delta)
      : resizeFrame(start, drag.handle, delta, source, false)
    setCrop(next)
  }

  function onPointerUp() {
    drag_ref.current = null
  }

  const image_style = useMemo(() => ({
    width: `${1 / Math.max(crop.width, CROP_MIN_FRACTION) * PERCENT_SCALE}%`,
    height: `${1 / Math.max(crop.height, CROP_MIN_FRACTION) * PERCENT_SCALE}%`,
    left: `${-crop.x / Math.max(crop.width, CROP_MIN_FRACTION) * PERCENT_SCALE}%`,
    top: `${-crop.y / Math.max(crop.height, CROP_MIN_FRACTION) * PERCENT_SCALE}%`,
  }), [crop])

  return (
    <div className="book-texture-crop-editor">
      <div className="book-texture-crop-editor-box">
        <div className="book-texture-crop-editor-head">
          <strong>裁剪源图</strong>
        </div>
        <div className="book-texture-crop-editor-stage-wrap">
          <div
            ref={stage_ref}
            className="book-texture-crop-editor-stage"
            style={{
              aspectRatio: source.width > 0 && source.height > 0
                ? `${source.width} / ${source.height}`
                : '3 / 4',
              maxWidth: `calc((100vh - 220px) * ${source.width / source.height || 0.75})`,
            }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <img src={source.preview_url} alt="" draggable={false} />
            <div
              className="book-texture-crop-selection"
              style={{
                left: `${crop.x * PERCENT_SCALE}%`,
                top: `${crop.y * PERCENT_SCALE}%`,
                width: `${crop.width * PERCENT_SCALE}%`,
                height: `${crop.height * PERCENT_SCALE}%`,
              }}
              onPointerDown={event => onPointerDown(event, 'move')}
            >
              <div className="book-texture-crop-grid" />
              {CROP_EDGES.map(handle => (
                <span
                  key={handle}
                  className={`book-texture-crop-edge is-${handle}`}
                  onPointerDown={event => {
                    event.stopPropagation()
                    onPointerDown(event, handle)
                  }}
                />
              ))}
              {CROP_CORNERS.map(handle => (
                <span
                  key={handle}
                  className={`book-texture-crop-handle is-${handle}`}
                  onPointerDown={event => {
                    event.stopPropagation()
                    onPointerDown(event, handle)
                  }}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="book-texture-crop-editor-footer">
          <Button
            color-theme="normal"
            showShadow={false}
            onClick={() => setCrop(FULL_CROP)}
          >重置</Button>
          <span />
          <Button
            color-theme="normal"
            showShadow={false}
            onClick={onCancel}
          >取消</Button>
          <Button
            color-theme="primary"
            showShadow={false}
            onClick={() => onConfirm(crop)}
          >确定</Button>
        </div>
      </div>
    </div>
  )
}

function SourcePicker({
  groups,
  related_loading,
  related_error,
  uploading,
  upload_error,
  title = '选择图片',
  single = false,
  overCrop = false,
  autoFocus = false,
  onPick,
  onUploadFiles,
  onClose,
}: {
  groups: SourceGroup[]
  related_loading: boolean
  related_error: string | null
  uploading: boolean
  upload_error: string | null
  title?: string
  single?: boolean
  overCrop?: boolean
  autoFocus?: boolean
  onPick: (option: SourceOption) => void
  onUploadFiles: (files: File[]) => void
  onClose: () => void
}) {
  const has_options = groups.some(group => group.options.length > 0)
  const dialog_ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (autoFocus) dialog_ref.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [onClose])

  return (
    <div className={`book-texture-picker-backdrop${overCrop ? ' is-over-crop' : ''}`} onClick={onClose}>
      <div
        ref={dialog_ref}
        className="book-texture-picker"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
      >
        <div className="book-texture-picker-head">
          <strong>{title}</strong>
          <div className="book-texture-picker-head-actions">
            <label className="book-texture-picker-upload">
              {uploading ? '读取中…' : '选择本地图片'}
              <input
                type="file"
                accept="image/*"
                multiple={!single}
                disabled={uploading}
                onChange={event => {
                  const files = Array.from(event.currentTarget.files ?? [])
                  event.currentTarget.value = ''
                  if (files.length > 0) {
                    onUploadFiles(files)
                  }
                }}
              />
            </label>
            <Button
              color-theme="normal"
              showShadow={false}
              onClick={onClose}
            >取消</Button>
          </div>
        </div>
        <div className="book-texture-picker-body">
          {!has_options && related_loading && (
            <div className="book-texture-message">读取图片…</div>
          )}
          {groups.map(group => (
            <section
              key={group.key}
              className={`book-texture-picker-group is-${group.kind}`}
            >
              <h4 className="book-texture-picker-group-title">
                {group.kind === 'current' ? '当前项目：' : '关联项目：'}
                {group.title}
              </h4>
              {group.relation_tags.length > 0 && (
                <div className="book-texture-picker-relations">
                  {group.relation_tags.map(tag_name => (
                    <span key={tag_name}>{tag_name}</span>
                  ))}
                </div>
              )}
              {group.options.length === 0
                ? <div className="book-texture-picker-empty">没有可用图片</div>
                : (
                  <div className="book-texture-picker-grid">
                    {group.options.map(option => (
                      <button
                        key={`${group.key}:${option.file_id}`}
                        type="button"
                        onClick={() => onPick(option)}
                      >
                        <img src={option.preview_url} alt="" loading="lazy" />
                        <span>{option.title}</span>
                      </button>
                    ))}
                  </div>
                )}
            </section>
          ))}
          {related_loading && (
            <div className="book-texture-picker-loading">正在读取关联漫画…</div>
          )}
          {related_error !== null && (
            <div className="book-texture-picker-error">{related_error}</div>
          )}
          {upload_error !== null && (
            <div className="book-texture-picker-error">{upload_error}</div>
          )}
        </div>
      </div>
    </div>
  )
}

function sourceFromConfig(
  source: TextureSource,
  options: SourceOption[],
): SelectedSource {
  const option = options.find(item => item.file_id === source.file_id)
  return {
    key: nextSourceKey(),
    file_id: source.file_id,
    preview_url: option?.full_url ?? blobUrl(source.file_id),
    width: source.width,
    height: source.height,
    crop: source.crop,
  }
}

function legacySources(
  config: NonNullable<ReturnType<typeof getBookTexture>>,
  options: SourceOption[],
): SelectedSource[] {
  if (config.version === BOOK_TEXTURE_CONFIG_VERSION) {
    return config.sources.map(source => sourceFromConfig(source, options))
  }
  if (config.mode === 'no-spine') {
    return [
      config.front_file_id,
      ...(config.back_file_id === null ? [] : [config.back_file_id]),
    ].map(file_id => {
      const option = options.find(item => item.file_id === file_id)
      return {
        key: nextSourceKey(),
        file_id,
        preview_url: option?.full_url ?? blobUrl(file_id),
        width: option?.width || config.image_width,
        height: option?.height || config.image_height,
        crop: FULL_CROP,
      }
    })
  }
  const source_ids = config.source_file_ids.length > 0
    ? config.source_file_ids
    : [config.composite_file_id]
  return source_ids.map(file_id => {
    const option = options.find(item => item.file_id === file_id)
    return {
      key: nextSourceKey(),
      file_id,
      preview_url: option?.full_url ?? blobUrl(file_id),
      width: file_id === config.composite_file_id
        ? config.image_width
        : (option?.width || config.image_width),
      height: file_id === config.composite_file_id
        ? config.image_height
        : (option?.height || config.image_height),
      crop: FULL_CROP,
    }
  })
}

export default function BookTextureDialog({
  item,
  content_filter,
  onClose,
  onSaved,
}: {
  item: Item
  content_filter: FilterGroup | null
  onClose: () => void
  onSaved: (item: Item) => void
}) {
  const [step, setStep] = useState<DialogStep>('source')
  const [mode, setMode] = useState<DialogMode>('complete')
  const spine = useSpineDraft(item)
  const designing = step === 'crop' && mode === 'custom-spine'
  const [spineCrop, setSpineCrop] = useState<{ layer: SpineImageLayer; index: number | null } | null>(null)
  const [spine_library_open, setSpineLibraryOpen] = useState(false)
  const spine_library_trigger = useRef<HTMLButtonElement | null>(null)
  const [draftFiles] = useState(() => new TextureDraftFiles())
  const [direction, setDirection] = useState<BookDirection>(() => (
    getInitialDirection(item)
  ))
  const [options, setOptions] = useState<SourceOption[]>([])
  const [related_groups, setRelatedGroups] = useState<SourceGroup[]>([])
  const [uploading, setUploading] = useState(false)
  const [upload_error, setUploadError] = useState<string | null>(null)
  const [related_loading, setRelatedLoading] = useState(false)
  const [related_error, setRelatedError] = useState<string | null>(null)
  const related_loaded_ref = useRef(false)
  const related_loading_ref = useRef(false)
  const [options_loading, setOptionsLoading] = useState(true)
  const [initialized, setInitialized] = useState(false)
  const [selected, setSelected] = useState<SelectedSource[]>([])
  const [center_x, setCenterX] = useState(DEFAULT_SPINE_CENTER)
  const [spine_width, setSpineWidth] = useState(DEFAULT_SPINE_WIDTH)
  const [face_width, setFaceWidth] = useState(DEFAULT_FACE_WIDTH)
  const [picker_target, setPickerTarget] = useState<PickerTarget | null>(null)
  const spineCropPickerResolve = useRef<((source: TextureSource | null) => void) | null>(null)
  const [crop_draft, setCropDraft] = useState<CropDraft | null>(null)
  const [crop_drag_cursor, setCropDragCursor] = useState<
    'grabbing' | 'ew-resize' | null
  >(null)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const source_scroll_ref = useRef<HTMLDivElement>(null)
  const crop_overlay_ref = useRef<HTMLDivElement>(null)
  const crop_drag_ref = useRef<CropDrag | null>(null)
  const [source_strip_width, setSourceStripWidth] = useState(0)
  const [sourceHeight, setSourceHeight] = useState(0)

  useEffect(() => {
    if (spine_library_open) return
    spine_library_trigger.current?.focus()
  }, [spine_library_open])

  useEffect(() => {
    let active = true
    ;(async () => {
      let children: Item[] = []
      if (item.children.length > 0) {
        children = await requestAction('getItems', item.children)
      }
      return getSourceOptions(item, children)
    })().then(async next_options => {
      if (!active) {
        return
      }
      setOptions(next_options)
      const config = getBookTexture(item)
      if (!initialized) {
        if (config !== null) {
          const sources = legacySources(config, next_options)
          if (config.version === BOOK_TEXTURE_CONFIG_VERSION) {
            setMode(config.mode)
            if (config.mode === 'complete' || config.mode === 'spine-no-back') {
              setCenterX(config.crop.center_x)
              setSpineWidth(config.crop.spine_width)
              setFaceWidth(config.crop.face_width)
            }
          } else {
            setMode(config.mode)
            if (config.mode !== 'no-spine') {
              setCenterX(config.center_x)
              setSpineWidth(config.spine_width)
              setFaceWidth(config.face_width)
            }
          }
          setSelected(sources)
          setStep('crop')
        }
        setInitialized(true)
      }
      setOptionsLoading(false)
    }).catch(reason => {
      if (active) {
        setError(reason)
        setOptionsLoading(false)
        setInitialized(true)
      }
    })
    return () => {
      active = false
    }
  }, [item, initialized])

  useEffect(() => {
    const element = source_scroll_ref.current
    if (element === null) {
      return
    }
    const update = () => {
      setSourceStripWidth(Math.max(0, element.clientWidth))
      setSourceHeight(element.clientHeight)
    }
    update()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(update)
      observer.observe(element)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [initialized, options_loading])

  const total_source_aspect = selected.reduce(
    (sum, source) => sum + sourceAspect(source),
    0,
  )
  const plus_count = step === 'source'
    ? (selected.length === 0 ? 1 : 2)
    : 0
  const plus_width = plus_count * SOURCE_PLUS_WIDTH +
    (plus_count > 0 ? (plus_count * 2) * SOURCE_PLUS_MARGIN : 0)
  const fittedHeight = source_strip_width > 0 && total_source_aspect > 0
    ? Math.max(
      MIN_SOURCE_STRIP_HEIGHT,
      (source_strip_width - plus_width) / total_source_aspect,
    )
    : SOURCE_STRIP_HEIGHT
  const source_strip_height = designing && total_source_aspect > 0
    ? Math.max(1, Math.min(fittedHeight, sourceHeight - 66, (source_strip_width - 8) / total_source_aspect))
    : fittedHeight

  const can_use_cover_only = selected.length <= BOOK_TEXTURE_SPREAD_SOURCE_COUNT

  useEffect(() => {
    if (!can_use_cover_only && isCoverOnlyMode(mode)) {
      setMode('complete')
    }
  }, [can_use_cover_only, mode])

  const pickerSession = useRef(0)

  useEffect(() => () => {
    pickerSession.current++
    settleSpineCropPicker(null)
    draftFiles.dispose()
  }, [draftFiles])

  function settleSpineCropPicker(source: TextureSource | null) {
    const resolve = spineCropPickerResolve.current
    spineCropPickerResolve.current = null
    resolve?.(source)
  }

  function closePicker() {
    pickerSession.current++
    setUploading(false)
    setPickerTarget(null)
    settleSpineCropPicker(null)
  }

  function insertSources(sources: SelectedSource[], side: PickerSide) {
    if (side === 'spine') {
      const count = spine.design.layers.filter(layer => layer.kind === 'image').length
      const layers = sources.map(({ file_id, width, height, crop }, index) => imageLayer({
        file_id: file_id as TextureSource['file_id'], width, height, crop,
      }, count + index))
      if (layers.length === 1) {
        const layer = layers[0]
        const source = { ...layer.source, crop: initialCrop(layer.source, 'circle') }
        setSpineCrop({ layer: { ...layer, source, clip_shape: 'circle' }, index: null })
      } else {
        spine.append(layers)
      }
    } else {
      setSelected(prev => side === 'left' ? [...sources, ...prev] : [...prev, ...sources])
    }
  }

  async function selectLocalFiles(files: File[]) {
    if (!picker_target || uploading) return
    const target = picker_target
    if (target === 'spine-replace') {
      if (files.length !== 1) {
        setUploadError('重新选图时只能选择一张图片')
        return
      }
      const session = pickerSession.current
      setUploading(true)
      setUploadError(null)
      const file = files[0]!
      const url = draftFiles.add(file)
      try {
        const size = await load_image_size(url)
        if (session !== pickerSession.current) {
          draftFiles.release(url)
          return
        }
        settleSpineCropPicker({
          file_id: url as TextureSource['file_id'],
          width: size.width,
          height: size.height,
          crop: FULL_CROP,
        })
        closePicker()
      } catch {
        draftFiles.release(url)
        if (session === pickerSession.current) {
          setUploadError(`无法读取图片：${file.name}`)
          setUploading(false)
        }
      }
      return
    }
    if (target !== 'spine' && isCoverOnlyMode(mode) && selected.length + files.length > BOOK_TEXTURE_SPREAD_SOURCE_COUNT) {
      setUploadError(`${MODE_LABELS[mode]}时最多只能选择两张封面图片`)
      return
    }
    const session = pickerSession.current
    setUploading(true)
    setUploadError(null)
    const sources: SelectedSource[] = []
    for (const file of files) {
      const url = draftFiles.add(file)
      try {
        const size = await load_image_size(url)
        if (session !== pickerSession.current) throw new Error('选图已取消')
        sources.push({ key: nextSourceKey(), file_id: url, preview_url: url, ...size, crop: FULL_CROP })
      } catch {
        draftFiles.release(url)
        for (const source of sources) draftFiles.release(source.file_id)
        if (session === pickerSession.current) {
          setUploadError(`无法读取图片：${file.name}`)
          setUploading(false)
        }
        return
      }
    }
    insertSources(sources, target)
    closePicker()
  }

  async function loadRelatedGroups() {
    if (related_loaded_ref.current || related_loading_ref.current) {
      return
    }
    related_loading_ref.current = true
    setRelatedLoading(true)
    setRelatedError(null)
    const errors: string[] = []

    try {
      const tag_ids = [...new Set(item_tag_ids(item))]
      const tags = await Promise.all(
        tag_ids.map(tag_id => requestAction('getTag', { tag_id })),
      )
      const related_tags = tags
        .filter(tag => isRelatedTagName(tag.title))
        .sort((a, b) => a.title.localeCompare(b.title))

      if (related_tags.length === 0) {
        setRelatedGroups([])
        related_loaded_ref.current = true
        return
      }

      const parents = new Map<number, {
        item: Item
        relation_tags: Set<string>
      }>()

      for (const tag of related_tags) {
        try {
          let after_id
          while (true) {
            const page = await requestAction('listingItemAdvanced', {
              sort_by: 'id',
              after_id,
              desc: false,
              limit: RELATED_PAGE_SIZE,
              filter_groups: withContentPolicyFilter(
                [buildRelatedMangaFilter(tag.id)],
                content_filter,
              ),
            })

            if (!Array.isArray(page) || page.length === 0) {
              break
            }
            for (const parent of page) {
              if (parent.id === item.id) {
                continue
              }
              const entry = parents.get(parent.id)
              if (entry === undefined) {
                parents.set(parent.id, {
                  item: parent,
                  relation_tags: new Set([tag.title]),
                })
              } else {
                entry.relation_tags.add(tag.title)
              }
            }
            if (page.length < RELATED_PAGE_SIZE) {
              break
            }
            after_id = page[page.length - 1].id
          }
        } catch (error) {
          console.error('读取关联漫画失败', error)
          errors.push(`读取 ${tag.title} 失败`)
        }
      }

      const sorted_parents = [...parents.values()].sort((a, b) => {
        const a_tag = [...a.relation_tags].sort()[0] ?? ''
        const b_tag = [...b.relation_tags].sort()[0] ?? ''
        return a_tag.localeCompare(b_tag) || a.item.id - b.item.id
      })

      const groups: SourceGroup[] = []
      for (const parent of sorted_parents) {
        if (parent.item.children.length === 0) {
          continue
        }
        try {
          const children = await requestAction('getItems', parent.item.children)
          const child_options = getSourceOptionsFromItems(children)
          if (child_options.length === 0) {
            continue
          }
          groups.push({
            key: `related-${parent.item.id}`,
            kind: 'related',
            title: parent.item.title,
            relation_tags: [...parent.relation_tags].sort(),
            options: child_options,
          })
        } catch (error) {
          console.error('读取关联漫画页面失败', error)
          errors.push(`读取「${parent.item.title}」页面失败`)
        }
      }

      setRelatedGroups(groups)
      related_loaded_ref.current = true
      if (errors.length > 0) {
        setRelatedError(errors.join('；'))
      }
    } catch (error) {
      console.error('读取关联漫画失败', error)
      setRelatedError('读取关联漫画失败')
    } finally {
      related_loading_ref.current = false
      setRelatedLoading(false)
    }
  }

  const picker_groups = useMemo<SourceGroup[]>(() => [
    {
      key: 'current',
      kind: 'current',
      title: item.title,
      relation_tags: [],
      options,
    },
    ...related_groups,
  ], [item.title, options, related_groups])

  function openSourcePicker(side: PickerSide) {
    setUploadError(null)
    setPickerTarget(side)
    void loadRelatedGroups()
  }

  function openSpineCropPicker(): Promise<TextureSource | null> {
    if (picker_target !== null) return Promise.resolve(null)
    settleSpineCropPicker(null)
    setUploadError(null)
    setPickerTarget('spine-replace')
    void loadRelatedGroups()
    return new Promise(resolve => { spineCropPickerResolve.current = resolve })
  }

  function addSource(option: SourceOption, target: PickerTarget) {
    if (uploading) return
    if (target === 'spine-replace' && spineCropPickerResolve.current === null) return
    if (
      target !== 'spine'
      && target !== 'spine-replace'
      && isCoverOnlyMode(mode)
      && selected.length >= BOOK_TEXTURE_SPREAD_SOURCE_COUNT
    ) {
      return
    }
    const session = pickerSession.current
    ;(async () => {
      let width = option.width
      let height = option.height
      if (!(width > 0) || !(height > 0)) {
        try {
          const size = await load_image_size(option.full_url)
          width = size.width
          height = size.height
        } catch {
          if (session === pickerSession.current) setUploadError(`无法读取原图：${option.title}`)
          return
        }
      }
      if (session !== pickerSession.current) return
      if (target === 'spine-replace') {
        settleSpineCropPicker({
          file_id: option.file_id as TextureSource['file_id'],
          width,
          height,
          crop: FULL_CROP,
        })
        closePicker()
        return
      }
      const source: SelectedSource = {
        key: nextSourceKey(),
        file_id: option.file_id,
        preview_url: option.full_url,
        width,
        height,
        crop: FULL_CROP,
      }
      insertSources([source], target)
      closePicker()
    })()
  }

  function removeSource(index: number) {
    draftFiles.release(selected[index].file_id)
    setSelected(prev => prev.filter((_, i) => i !== index))
    if (crop_draft?.index === index) {
      setCropDraft(null)
    }
  }

  function openCropEditor(index: number) {
    const source = selected[index]
    if (source === undefined) {
      return
    }
    setCropDraft({ index, crop: source.crop })
  }

  function applyCrop(index: number, crop_value: NormalizedCrop) {
    setSelected(prev => prev.map((source, source_index) => (
      source_index === index
        ? { ...source, crop: crop_value }
        : source
    )))
    setCropDraft(null)
  }

  function openSpineLibrary(trigger: HTMLButtonElement) {
    spine_library_trigger.current = trigger
    setSpineLibraryOpen(true)
  }

  function applySpineDesign(design: SpineDesign) {
    const copied = clone_spine_design(design)
    spine.change(copied, copied.layers.length > 0 ? 0 : -1)
    setSpineLibraryOpen(false)
  }

  const crop = useMemo<BookCropParams>(() => ({
    center_x,
    spine_width,
    face_width,
  }), [center_x, spine_width, face_width])

  const crop_geometry = useMemo(() => {
    if (isCoverOnlyMode(mode)) {
      return null
    }
    const spine_start = clamp(center_x - spine_width / 2, 0, 1)
    const spine_end = clamp(center_x + spine_width / 2, 0, 1)
    const left_start = clamp(spine_start - face_width, 0, 1)
    const right_end = clamp(spine_end + face_width, 0, 1)
    return { spine_start, spine_end, left_start, right_end }
  }, [center_x, face_width, mode, spine_width])

  const crop_bands = useMemo(() => {
    if (crop_geometry === null) {
      return []
    }
    const { spine_start, spine_end, left_start, right_end } = crop_geometry
    const bands: Array<{ key: string, label: string, left: number, width: number }> = []
    if (direction === 'rtl') {
      bands.push({ key: 'left', label: '正面', left: left_start, width: spine_start - left_start })
      bands.push({ key: 'spine', label: '书脊', left: spine_start, width: spine_end - spine_start })
      if (mode === 'complete') {
        bands.push({ key: 'right', label: '背面', left: spine_end, width: right_end - spine_end })
      }
    } else {
      if (mode === 'complete') {
        bands.push({ key: 'left', label: '背面', left: left_start, width: spine_start - left_start })
      }
      bands.push({ key: 'spine', label: '书脊', left: spine_start, width: spine_end - spine_start })
      bands.push({ key: 'right', label: '正面', left: spine_end, width: right_end - spine_end })
    }
    return bands.filter(band => band.width > 0.0001)
  }, [crop_geometry, direction, mode])

  useEffect(() => {
    if (crop_drag_cursor === null) {
      return
    }
    const class_name = crop_drag_cursor === 'grabbing'
      ? 'is-book-texture-crop-dragging'
      : 'is-book-texture-crop-resizing'
    document.body.classList.add(class_name)
    return () => {
      document.body.classList.remove(class_name)
    }
  }, [crop_drag_cursor])

  function startCropDrag(
    event: React.PointerEvent<HTMLDivElement>,
    kind: CropDragKind,
  ) {
    const overlay = crop_overlay_ref.current
    if (overlay === null || crop_geometry === null) {
      return
    }
    setCropDragCursor(
      kind === 'face-left' ||
      kind === 'face-right' ||
      kind === 'spine-left' ||
      kind === 'spine-right'
        ? 'ew-resize'
        : 'grabbing',
    )
    crop_drag_ref.current = {
      kind,
      mode,
      start_x: event.clientX,
      overlay_width: overlay.getBoundingClientRect().width,
      center_x,
      spine_width,
      face_width,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
    event.stopPropagation()
  }

  function moveCropDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = crop_drag_ref.current
    if (drag === null || drag.overlay_width <= 0) {
      return
    }
    const dx = (event.clientX - drag.start_x) / drag.overlay_width
    if (drag.kind === 'center') {
      const half = drag.spine_width / 2
      setCenterX(clamp(drag.center_x + dx, half, 1 - half))
      return
    }
    if (drag.kind === 'spine-left' || drag.kind === 'spine-right') {
      const start_left = clamp(drag.center_x - drag.spine_width / 2, 0, 1)
      const start_right = clamp(drag.center_x + drag.spine_width / 2, 0, 1)

      if (drag.mode === 'spine-no-back') {
        if (drag.kind === 'spine-left') {
          const next_left = clamp(start_left + dx, 0, start_right - MIN_SPINE_WIDTH)
          const next_width = clamp(start_right - next_left, MIN_SPINE_WIDTH, SPINE_WIDTH_MAX)
          const final_left = start_right - next_width
          setSpineWidth(next_width)
          setCenterX((final_left + start_right) / 2)
        } else {
          const next_right = clamp(start_right + dx, start_left + MIN_SPINE_WIDTH, 1)
          const next_width = clamp(next_right - start_left, MIN_SPINE_WIDTH, SPINE_WIDTH_MAX)
          const final_right = start_left + next_width
          setSpineWidth(next_width)
          setCenterX((start_left + final_right) / 2)
        }
        return
      }

      const max_width = maxSpineWidthAtCenter(drag.center_x)
      const next_width = drag.kind === 'spine-left'
        ? clamp((drag.center_x - (start_left + dx)) * 2, MIN_SPINE_WIDTH, max_width)
        : clamp(((start_right + dx) - drag.center_x) * 2, MIN_SPINE_WIDTH, max_width)
      setSpineWidth(next_width)
      return
    }
    if (drag.kind === 'face-left') {
      setFaceWidth(clamp(drag.face_width - dx, MIN_FACE_WIDTH, FACE_WIDTH_MAX))
    } else {
      setFaceWidth(clamp(drag.face_width + dx, MIN_FACE_WIDTH, FACE_WIDTH_MAX))
    }
  }

  function endCropDrag() {
    crop_drag_ref.current = null
    setCropDragCursor(null)
  }

  async function save() {
    if (processing || picker_target || spineCrop || crop_draft) return
    if (selected.length === 0) {
      setError(new Error('请至少选择一张图片'))
      return
    }
    if (isCoverOnlyMode(mode) && selected.length > BOOK_TEXTURE_SPREAD_SOURCE_COUNT) {
      setError(new Error(`${MODE_LABELS[mode]}时最多只能选择两张图片`))
      return
    }

    setProcessing(true)
    setError(null)
    try {
      const previous = getBookTexture(item)
      // Editing labels, artwork, or switching between no-spine and custom-spine does not require re-encoding covers.
      const reuse = isCoverOnlyMode(mode) &&
        previous?.version === BOOK_TEXTURE_CONFIG_VERSION &&
        isCoverOnlyMode(previous.mode) &&
        previous.sources.length === selected.length &&
        previous.sources.every(({ file_id, crop }, i) => {
          const current = selected[i]
          return current.file_id === file_id && crop.x === current.crop.x && crop.y === current.crop.y &&
            crop.width === current.crop.width && crop.height === current.crop.height
        })
      const result = reuse ? previous : await requestAction('generateBookTexture', {
        mode,
        direction,
        sources: await Promise.all(selected.map(async source => ({
          file_id: await draftFiles.resolve(source.file_id),
          crop: source.crop,
        }))),
        crop: isCoverOnlyMode(mode) ? undefined : crop,
      })

      let config: BookTextureConfigV2
      if (result.mode === 'no-spine' || result.mode === 'custom-spine') {
        const sources = result.sources
        let normalized_sources: [TextureSource] | [TextureSource, TextureSource]
        let assets: CoverOnlyAssetsV2
        if (result.assets.kind === 'single') {
          if (sources.length !== 1) {
            throw new Error(`${MODE_LABELS[mode]}的正面资源异常`)
          }
          normalized_sources = [sources[0]]
          assets = {
            kind: 'single',
            faces: { front: result.assets.faces.front },
            thumbs: { front: result.assets.thumbs.front },
          }
        } else {
          if (sources.length !== BOOK_TEXTURE_SPREAD_SOURCE_COUNT) {
            throw new Error(`${MODE_LABELS[mode]}的正反面资源异常`)
          }
          normalized_sources = [sources[0], sources[1]]
          assets = {
            kind: 'spread',
            faces: {
              left: result.assets.faces.left,
              right: result.assets.faces.right,
            },
            thumbs: {
              left: result.assets.thumbs.left,
              right: result.assets.thumbs.right,
            },
          }
        }
        if (mode === 'custom-spine') {
          config = {
            version: BOOK_TEXTURE_CONFIG_VERSION,
            mode: 'custom-spine',
            spine_design: await draftFiles.resolveSpine(spine.design),
            sources: normalized_sources,
            assets,
          }
        } else {
          config = {
            version: BOOK_TEXTURE_CONFIG_VERSION,
            mode: 'no-spine',
            sources: normalized_sources,
            assets,
          }
        }
      } else if (result.mode === 'spine-no-back') {
        config = {
          version: BOOK_TEXTURE_CONFIG_VERSION,
          mode: 'spine-no-back',
          sources: result.sources,
          crop,
          assets: {
            faces: {
              front: result.assets.faces.front,
              spine: result.assets.faces.spine,
            },
            thumbs: {
              front: result.assets.thumbs.front,
            },
          },
          back_missing: true,
        }
      } else {
        config = {
          version: BOOK_TEXTURE_CONFIG_VERSION,
          mode: 'complete',
          sources: result.sources,
          crop,
          assets: {
            faces: {
              left: result.assets.faces.left,
              spine: result.assets.faces.spine,
              right: result.assets.faces.right,
            },
            thumbs: {
              left: result.assets.thumbs.left,
              right: result.assets.thumbs.right,
            },
          },
        }
      }

      const attributes = {
        ...item.attributes,
        [PAGE_DIRECTION_ATTRIBUTE]: direction,
        [BOOK_TEXTURE_ATTRIBUTE]: config,
      }
      await requestAction('updateItem', {
        id: item.id,
        data: { attributes },
      }, item)
      onSaved({ ...item, attributes } as Item)
    } catch (reason) {
      setError(reason)
    } finally {
      setProcessing(false)
    }
  }

  return (
    <div className="book-texture-backdrop" role="presentation">
      <div
        className={`book-texture-dialog${designing ? ' is-designing' : ''}`}
        role="dialog" aria-modal="true" aria-busy={processing}
        ref={element => {
          if (element) {
            element.inert = processing || picker_target !== null || crop_draft !== null ||
              !!spineCrop || spine_library_open
          }
        }}
      >
        <div className="book-texture-head">
          <h2>设定图书贴图</h2>
          <div className="book-texture-direction">
            <span>阅读方向</span>
            <select
              value={direction}
              onChange={event => setDirection(event.target.value as BookDirection)}
            >
              <option value="rtl">RTL</option>
              <option value="ltr">LTR</option>
            </select>
          </div>
        </div>

        {
          options_loading || !initialized
            ? <div className="book-texture-message">读取图片…</div>
            : (
              <>
                <div className="book-texture-source-scroll" ref={source_scroll_ref}>
                  <div className="book-texture-source-stage">
                    {step === 'source' && (
                      <button
                        type="button"
                        className="book-texture-plus"
                        style={{ height: `${source_strip_height}px` }}
                        onClick={() => openSourcePicker('left')}
                        disabled={isCoverOnlyMode(mode) && selected.length >= BOOK_TEXTURE_SPREAD_SOURCE_COUNT}
                        title="在左侧添加图片"
                      >+</button>
                    )}
                    {selected.map((source, index) => (
                      <SourcePreview
                        key={source.key}
                        source={source}
                        strip_height={source_strip_height}
                        showActions
                        onEdit={() => openCropEditor(index)}
                        onDelete={() => removeSource(index)}
                      />
                    ))}
                    {step === 'source' && selected.length > 0 && (
                      <button
                        type="button"
                        className="book-texture-plus"
                        style={{ height: `${source_strip_height}px` }}
                        onClick={() => openSourcePicker('right')}
                        disabled={isCoverOnlyMode(mode) && selected.length >= BOOK_TEXTURE_SPREAD_SOURCE_COUNT}
                        title="在右侧添加图片"
                      >+</button>
                    )}
                    {step === 'crop' && !isCoverOnlyMode(mode) && (
                      <div
                        ref={crop_overlay_ref}
                        className="book-texture-crop-bands"
                        style={{ height: `${source_strip_height}px` }}
                        onPointerMove={moveCropDrag}
                        onPointerUp={endCropDrag}
                        onPointerCancel={endCropDrag}
                      >
                        {crop_bands.map(band => {
                          const face_drag_kind = (
                            band.key === 'left' || band.key === 'right'
                          )
                            ? 'center'
                            : null
                          return (
                            <div
                              key={band.key}
                              className={`book-texture-crop-band is-${band.key}`}
                              style={{
                                left: `${band.left * PERCENT_SCALE}%`,
                                width: `${band.width * PERCENT_SCALE}%`,
                              }}
                              title={face_drag_kind === null
                                ? undefined
                                : '拖动调整中线位置'}
                              onPointerDown={face_drag_kind === null
                                ? undefined
                                : event => startCropDrag(event, face_drag_kind)}
                            >
                              <span>{band.label}</span>
                            </div>
                          )
                        })}
                        {crop_geometry !== null && (
                          <>
                            <div
                              className="book-texture-crop-spine-body"
                              style={{
                                left: `${crop_geometry.spine_start * PERCENT_SCALE}%`,
                                width: `${(crop_geometry.spine_end - crop_geometry.spine_start) * PERCENT_SCALE}%`,
                              }}
                              title="拖动调整中线位置"
                              onPointerDown={event => startCropDrag(event, 'center')}
                            />
                            <div
                              className="book-texture-crop-spine-guide is-left"
                              style={{ left: `${crop_geometry.spine_start * PERCENT_SCALE}%` }}
                              title="拖动调整书脊宽度"
                              onPointerDown={event => startCropDrag(event, 'spine-left')}
                            />
                            <div
                              className="book-texture-crop-spine-guide is-right"
                              style={{ left: `${crop_geometry.spine_end * PERCENT_SCALE}%` }}
                              title="拖动调整书脊宽度"
                              onPointerDown={event => startCropDrag(event, 'spine-right')}
                            />
                            <div
                              className="book-texture-crop-face-guide is-left"
                              style={{ left: `${crop_geometry.left_start * PERCENT_SCALE}%` }}
                              title="拖动调整书面宽度"
                              onPointerDown={event => startCropDrag(event, 'face-left')}
                            />
                            <div
                              className="book-texture-crop-face-guide is-right"
                              style={{ left: `${crop_geometry.right_end * PERCENT_SCALE}%` }}
                              title="拖动调整书面宽度"
                              onPointerDown={event => startCropDrag(event, 'face-right')}
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {step === 'source'
                  ? (
                    <div className="book-texture-footer">
                      <Button
                        color-theme="normal"
                        showShadow={false}
                        className="book-texture-footer-cancel"
                        onClick={onClose}
                      >取消</Button>
                      <span>已选择 {selected.length} 张图片</span>
                      <Button
                        color-theme="primary"
                        showShadow={false}
                        disabled={selected.length === 0 || processing}
                        onClick={() => setStep('crop')}
                      >下一步</Button>
                    </div>
                  )
                  : (
                    <>
                      <div
                        className="book-texture-modes"
                        role="radiogroup"
                        aria-label="贴图模式"
                      >
                        {(Object.keys(MODE_LABELS) as DialogMode[])
                          .filter(value => (
                            !isCoverOnlyMode(value) || can_use_cover_only
                          ))
                          .map(value => (
                            <label
                              key={value}
                              className={mode === value ? 'active' : ''}
                            >
                              <input
                                type="radio"
                                name="book-texture-mode"
                                value={value}
                                checked={mode === value}
                                onChange={() => setMode(value)}
                              />
                              {MODE_LABELS[value]}
                            </label>
                          ))}
                      </div>

                      {designing && (
                        <SpineEditor
                          draft={spine}
                          onInsert={() => openSourcePicker('spine')}
                          onCrop={index => {
                            const layer = spine.design.layers[index]
                            if (layer.kind === 'image') setSpineCrop({ index, layer })
                          }}
                          onCopySpine={openSpineLibrary}
                        />
                      )}
                      {isCoverOnlyMode(mode)
                        ? (
                          <div className="book-texture-no-spine-note">
                            {selected.length === 1
                              ? '单张图片作为正面，背面使用默认样式。'
                              : direction === 'rtl'
                                ? 'RTL：左图作为正面，右图作为背面。'
                                : 'LTR：右图作为正面，左图作为背面。'}
                          </div>
                        )
                        : (
                          <>
                            <label>
                              中线位置 {Math.round(center_x * PERCENT_SCALE)}%
                              <input
                                type="range"
                                min={spine_width / 2}
                                max={1 - spine_width / 2}
                                step="0.001"
                                value={center_x}
                                onChange={event => {
                                  setCenterX(clamp(
                                    Number(event.target.value),
                                    spine_width / 2,
                                    1 - spine_width / 2,
                                  ))
                                }}
                              />
                            </label>
                            <label>
                              书脊宽度 {Math.round(spine_width * PERCENT_SCALE)}%
                              <input
                                type="range"
                                min={MIN_SPINE_WIDTH}
                                max={maxSpineWidthAtCenter(center_x)}
                                step="0.001"
                                value={spine_width}
                                onChange={event => {
                                  setSpineWidth(clamp(
                                    Number(event.target.value),
                                    MIN_SPINE_WIDTH,
                                    maxSpineWidthAtCenter(center_x),
                                  ))
                                }}
                              />
                            </label>
                            <label>
                              书面宽度 {Math.round(face_width * PERCENT_SCALE)}%
                              <input
                                type="range"
                                min="0.1"
                                max={FACE_WIDTH_MAX}
                                step="0.001"
                                value={face_width}
                                onChange={event => setFaceWidth(Number(event.target.value))}
                              />
                            </label>
                            {mode === 'spine-no-back' && (
                              <div className="book-texture-missing-back-note">
                                背面缺失，3D 书背面使用 fallback。
                              </div>
                            )}
                          </>
                        )
                      }

                      <div className="book-texture-footer">
                        <Button
                          color-theme="normal"
                          showShadow={false}
                          className="book-texture-footer-cancel"
                          onClick={onClose}
                        >取消</Button>
                        <Button
                          color-theme="normal"
                          showShadow={false}
                          onClick={() => setStep('source')}
                        >上一步</Button>
                        <Button
                          color-theme="primary"
                          showShadow={false}
                          disabled={processing || selected.length === 0}
                          onClick={() => void save()}
                        >{processing ? '保存中…' : '保存'}</Button>
                      </div>
                    </>
                  )
                }
              </>
            )
        }

        {error !== null && (
          <div className="book-texture-error">操作失败，请重试</div>
        )}
      </div>

      {picker_target !== null && (
        <SourcePicker
          groups={picker_groups}
          related_loading={related_loading}
          related_error={related_error}
          uploading={uploading}
          upload_error={upload_error}
          title={picker_target === 'spine-replace' ? '重新选择图片' : '选择图片'}
          single={picker_target === 'spine-replace'}
          overCrop={picker_target === 'spine-replace'}
          autoFocus={picker_target === 'spine-replace'}
          onPick={option => addSource(option, picker_target)}
          onUploadFiles={files => { void selectLocalFiles(files) }}
          onClose={closePicker}
        />
      )}
      {spineCrop && (
        <SpineCropEditor
          layer={spineCrop.layer}
          background={spine.design.background}
          blocked={picker_target === 'spine-replace'}
          onPickSource={openSpineCropPicker}
          onReleaseDraftFile={file_id => draftFiles.release(file_id)}
          onCancel={() => {
            if (spineCrop.index === null) draftFiles.release(spineCrop.layer.source.file_id)
            setSpineCrop(null)
          }}
          onConfirm={layer => {
            if (spineCrop.index === null) {
              if (layer.source.file_id !== spineCrop.layer.source.file_id) {
                draftFiles.release(spineCrop.layer.source.file_id)
              }
              spine.append([layer])
            } else {
              spine.replace(spineCrop.index, layer)
            }
            setSpineCrop(null)
          }}
        />
      )}
      {crop_draft !== null && (
        <SourceCropEditor
          source={selected[crop_draft.index]}
          onCancel={() => setCropDraft(null)}
          onConfirm={crop_value => {
            applyCrop(crop_draft.index, crop_value)
          }}
        />
      )}
      {spine_library_open && (
        <SpineLibraryDialog
          item={item}
          content_filter={content_filter}
          onClose={() => setSpineLibraryOpen(false)}
          onPick={applySpineDesign}
        />
      )}
    </div>
  )
}
