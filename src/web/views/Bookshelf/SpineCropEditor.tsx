import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { SpineClipShape, SpineImageLayer, SpineImageRotation, TextureSource } from './book-texture'
import {
  centeredMaxCrop, CROP_CORNERS, CROP_EDGES, fitView, frameCenter, initialCrop, moveFrame,
  nextClockwiseRotation, resizeFrame, rotatedCropAspect, sourceCrop, squareFrame,
  transformImage, type CropHandle, type CropView, type Point,
} from './spine-crop'
import { SpineArtwork, spineImageUrl } from './SpineRenderer'
import './SpineCropEditor.scss'

const shapes: Record<SpineClipShape, string> = { circle: '圆形', square: '正方形', rect: '自由矩形' }

type Drag = {
  action: CropHandle | 'move' | 'pan' | 'pinch'
  start: Point
  view: CropView
  distance?: number
}

function stagePoint(stage: HTMLElement, event: { clientX: number; clientY: number }): Point {
  const rect = stage.getBoundingClientRect()
  return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
}

function pinch(points: Map<number, Point>, stage: HTMLElement) {
  const [a, b] = points.values()
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const distance = Math.hypot((b.x - a.x) * stage.clientWidth, (b.y - a.y) * stage.clientHeight)
  return { center, distance: Math.max(1, distance) }
}

export default function SpineCropEditor({
  layer,
  background,
  blocked = false,
  onPickSource,
  onReleaseDraftFile,
  onCancel,
  onConfirm,
}: {
  layer: SpineImageLayer
  background: string
  blocked?: boolean
  onPickSource: () => Promise<TextureSource | null>
  onReleaseDraftFile: (file_id: string) => void
  onCancel: () => void
  onConfirm: (layer: SpineImageLayer) => void
}) {
  const [source, setSource] = useState(layer.source)
  const [shape, setShape] = useState<SpineClipShape>(layer.clip_shape ?? 'rect')
  const [rotation, setRotation] = useState<SpineImageRotation>(layer.rotation ?? 0)
  const [view, setView] = useState(() => fitView(source.crop))
  const [panMode, setPanMode] = useState(false)
  const [requestingSource, setRequestingSource] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const root = useRef<HTMLDivElement>(null)
  const reselectButton = useRef<HTMLButtonElement>(null)
  const pendingDraftFile = useRef<string | null>(null)
  const restoreFocus = useRef(false)
  const mounted = useRef(true)
  const stage = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const drag = useRef<Drag | null>(null)
  const { frame, zoom, origin } = view
  const crop = sourceCrop(view)
  const preview = { ...layer, rotation, clip_shape: shape, source: { ...source, crop } }
  const ratio = source.width / source.height
  const cropRatio = rotatedCropAspect(source, crop, rotation)
  const url = spineImageUrl(source.file_id)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (root.current !== null) root.current.inert = blocked
  }, [blocked])

  useEffect(() => {
    if (blocked || requestingSource || !restoreFocus.current) return
    restoreFocus.current = false
    reselectButton.current?.focus()
  }, [blocked, requestingSource])

  useEffect(() => {
    const element = stage.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (drag.current) return
      const anchor = stagePoint(element, event)
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.05))
      setView(current => transformImage(current, current.zoom * factor, anchor))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return
    const element = event.currentTarget
    const point = stagePoint(element, event)
    if (event.isTrusted) element.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, point)
    if (pointers.current.size === 2) {
      const { center, distance } = pinch(pointers.current, element)
      drag.current = { action: 'pinch', view, start: center, distance }
      return
    }
    const target = event.target as HTMLElement
    const handle = target.dataset.handle as CropHandle | undefined
    const inside = target.closest('.spine-crop-selection')
    const pan = handle === undefined && zoom > 1 && (panMode || !inside)
    drag.current = { action: handle ?? (pan ? 'pan' : 'move'), view, start: point }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || !pointers.current.has(event.pointerId)) return
    const point = stagePoint(event.currentTarget, event)
    pointers.current.set(event.pointerId, point)
    const { action, view: base, start } = gesture
    if (action === 'pinch') {
      const { center, distance } = pinch(pointers.current, event.currentTarget)
      setView(transformImage(base, base.zoom * distance / gesture.distance!, start, center))
    } else if (action === 'pan') {
      setView(transformImage(base, base.zoom, start, point))
    } else {
      const delta = { x: point.x - start.x, y: point.y - start.y }
      const next = action === 'move'
        ? moveFrame(base.frame, delta)
        : resizeFrame(base.frame, action, delta, source, shape !== 'rect')
      setView({ ...base, frame: next })
    }
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    drag.current = null
    // A pinch ends when either finger lifts; wait for a new gesture before moving the frame.
    pointers.current.clear()
  }

  function chooseShape(next: SpineClipShape) {
    if (next !== 'rect' && shape === 'rect') setView({ ...view, frame: squareFrame(frame, source) })
    setShape(next)
  }

  function rotateRight() {
    setRotation(nextClockwiseRotation(rotation))
  }

  async function reselect() {
    if (requestingSource) return
    const target_aspect = shape === 'rect'
      ? (source.width * crop.width) / (source.height * crop.height)
      : 1
    setRequestingSource(true)
    let next_source: TextureSource | null = null
    try {
      next_source = await onPickSource()
    } catch {
      return
    } finally {
      if (mounted.current) {
        setRequestingSource(false)
        restoreFocus.current = true
      }
    }
    if (!mounted.current) {
      if (
        next_source !== null
        && next_source.file_id.startsWith('blob:')
        && next_source.file_id !== source.file_id
      ) {
        onReleaseDraftFile(next_source.file_id)
      }
      return
    }
    if (next_source === null || next_source.file_id === source.file_id) return
    const previousDraftFile = pendingDraftFile.current
    pendingDraftFile.current = next_source.file_id.startsWith('blob:') ? next_source.file_id : null
    const next_crop = centeredMaxCrop(target_aspect, next_source)
    setSource({ ...next_source, crop: next_crop })
    setView(fitView(next_crop))
    setStatus('loading')
    setPanMode(false)
    drag.current = null
    pointers.current.clear()
    if (previousDraftFile !== null) onReleaseDraftFile(previousDraftFile)
  }

  function cancel() {
    if (pendingDraftFile.current !== null) {
      onReleaseDraftFile(pendingDraftFile.current)
      pendingDraftFile.current = null
    }
    onCancel()
  }

  function confirm() {
    pendingDraftFile.current = null
    onConfirm(preview)
  }

  const selection = {
    left: `${frame.x * 100}%`, top: `${frame.y * 100}%`,
    width: `${frame.width * 100}%`, height: `${frame.height * 100}%`,
  }
  return (
    <div
      ref={root}
      className="book-texture-crop-editor"
      aria-hidden={blocked || undefined}
      onKeyDown={event => {
        if (event.key === 'Escape' && !blocked) {
          event.stopPropagation()
          cancel()
        }
      }}
    >
      <section className="spine-crop" role="dialog" aria-modal="true" aria-label="裁剪书脊配图">
        <header>
          <strong>裁剪书脊配图</strong>
          <div className="spine-crop-head-actions">
            <button
              ref={reselectButton}
              type="button"
              disabled={requestingSource}
              onClick={() => { void reselect() }}
            >重新选图</button>
            <button type="button" className="spine-crop-close" onClick={cancel} aria-label="关闭" autoFocus>×</button>
          </div>
        </header>
        <div className="spine-crop-workspace">
          <div ref={stage} className={`spine-crop-stage${panMode && zoom > 1 ? ' is-pan' : ''}`}
            style={{ aspectRatio: String(ratio), width: `min(100cqw, ${100 * ratio}cqh)` }}
            onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
            <div className="spine-crop-viewport">
              <svg className="spine-crop-image" viewBox="0 0 1 1" preserveAspectRatio="none"
                role="img" aria-label="配图原图"
                style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%`, left: `${origin.x * 100}%`, top: `${origin.y * 100}%` }}>
                <image href={url} width={1} height={1} preserveAspectRatio="none"
                  onLoad={() => setStatus('ready')} onError={() => setStatus('error')} />
              </svg>
              {status === 'ready' && <div className={`spine-crop-selection is-${shape}`} style={selection} />}
            </div>
            {status === 'ready' && (
              <div className="spine-crop-handles" style={selection}>
                {CROP_EDGES.map(handle => (
                  <span key={handle} data-handle={handle} className={`spine-crop-edge is-${handle}`} />
                ))}
                {CROP_CORNERS.map(handle => (
                  <span key={handle} data-handle={handle} className={`spine-crop-corner is-${handle}`} />
                ))}
              </div>
            )}
          </div>
          {status !== 'ready' && <span role="status">{status === 'error' ? '原图加载失败，请重新选图' : '正在读取原图…'}</span>}
        </div>
        <aside>
          <strong>裁剪形状</strong>
          <div className="spine-crop-shapes">
            {(Object.keys(shapes) as SpineClipShape[]).map(key => (
              <button type="button" key={key} aria-pressed={key === shape} onClick={() => chooseShape(key)}>{shapes[key]}</button>
            ))}
          </div>
          <strong>裁剪预览</strong>
          <div className="spine-crop-preview" style={{ background }}>
            <svg viewBox={`0 0 ${cropRatio} 1`} width="100%" height="100%">
              <SpineArtwork layer={preview} bounds={{ x: 0, y: 0, width: cropRatio, height: 1 }} />
            </svg>
          </div>
          <div className="spine-crop-tools">
            <label>缩放 <output>{Math.round(zoom * 100)}%</output>
              <input type="range" aria-label="缩放原图" min={1} max={8} step={0.01} value={zoom}
                onChange={event => setView(transformImage(view, event.currentTarget.valueAsNumber, frameCenter(frame)))} />
            </label>
            <button type="button" disabled={zoom <= 1} aria-pressed={panMode && zoom > 1}
              onClick={() => setPanMode(!panMode)}>平移原图</button>
            <div className="spine-crop-rotate">
              <button type="button" onClick={rotateRight} aria-label="向右旋转裁剪后的配图 90 度">向右旋转 90°</button>
              <output aria-label="裁剪结果旋转角度">裁剪后 {rotation}°</output>
            </div>
            <small>拖动选区或四角、四边调整取景。旋转作用于裁剪后的配图，不改动原图和裁剪框。重新选图会保持当前裁剪比例，并将新图居中放到最大。滚轮或双指缩放，放大后可拖动暗部平移。</small>
          </div>
        </aside>
        <footer>
          <button type="button" onClick={() => {
            setRotation(0)
            setView(fitView(initialCrop(source, shape)))
            setPanMode(false)
          }}>重置</button>
          <button type="button" onClick={() => { setView(fitView(crop)); setPanMode(false) }}>适应窗口</button>
          <button type="button" onClick={cancel}>取消</button>
          <button type="button" disabled={status !== 'ready'} onClick={confirm}>确定</button>
        </footer>
      </section>
    </div>
  )
}
