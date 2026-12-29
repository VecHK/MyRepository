import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { SPINE_DESIGN_MAX_WIDTH, SPINE_DESIGN_MIN_WIDTH, type SpineLayer } from './book-texture'
import { BOOK_REFERENCE_HEIGHT } from './book-geometry'
import {
  DEFAULT_MARK_COLOR, layerBox, moveLayer, scaleLayer,
  SPINE_MAX_FONT, SPINE_MIN_FONT, spineContentBounds,
} from './spine-layout'
import SpineRenderer from './SpineRenderer'
import type { useSpineDraft } from './useSpineDraft'
import './SpineEditor.scss'

type Draft = ReturnType<typeof useSpineDraft>
type Drag = {
  pointer: number
  index: number
  layer: SpineLayer
  resize: boolean
  x: number
  y: number
  units: number
}

function SpineCanvas({ draft, onCrop, onCopySpine }: {
  draft: Draft
  onCrop: (index: number) => void
  onCopySpine: (trigger: HTMLButtonElement) => void
}) {
  const { selected, design } = draft
  const { thickness, layers } = design
  const bounds = spineContentBounds(design)
  const [zoom, setZoom] = useState(1)
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<SpineLayer | null>(null)
  const layer = preview ?? layers[selected]
  const box = layer && layerBox(layer, thickness, bounds)

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return
    event.currentTarget.focus({ preventScroll: true })
    const target = (event.target as Element).closest<SVGElement>('[data-layer]')
    if (!target) {
      draft.select(-1)
      return
    }
    const index = Number(target.dataset.layer)
    draft.select(index)
    drag.current = {
      pointer: event.pointerId, index, layer: layers[index], resize: target.hasAttribute('data-resize'),
      x: event.clientX, y: event.clientY,
      units: BOOK_REFERENCE_HEIGHT / event.currentTarget.getBoundingClientRect().height,
    }
    if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function dragged(event: PointerEvent<HTMLDivElement>, gesture: Drag) {
    const dx = (event.clientX - gesture.x) * gesture.units
    const dy = (event.clientY - gesture.y) * gesture.units
    return gesture.resize
      ? scaleLayer(gesture.layer, thickness, dx, dy, bounds)
      : moveLayer(gesture.layer, thickness, dx, dy, bounds, true)
  }

  function cancel(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return
    drag.current = null
    setPreview(null)
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 1) {
      draft.replace(gesture.index, dragged(event, gesture))
    }
    cancel(event)
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (drag.current || event.nativeEvent.isComposing) return
    const step = event.shiftKey ? 10 : 1
    const delta: Record<string, [number, number]> = {
      ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0],
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      if (event.shiftKey) draft.redo()
      else draft.undo()
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      draft.remove()
    } else if (layer && delta[event.key]) {
      draft.replace(selected, moveLayer(layer, thickness, ...delta[event.key], bounds))
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const visible = preview ? { ...design, layers: layers.map((item, i) => i === selected ? preview : item) } : design
  return (
    <section className="spine-studio">
      <header>
        <strong>书脊</strong>
        <button
          type="button"
          title="从其他书复制自定义书脊"
          onClick={event => onCopySpine(event.currentTarget)}
        >复制书脊</button>
        <button type="button" onClick={() => setZoom(zoom === 1 ? 1.5 : 1)}>{zoom === 1 ? '放大' : '适应'}</button>
      </header>
      <div className="spine-scroll" onPointerDown={event => {
        if (event.target === event.currentTarget) draft.select(-1)
      }}>
        <div
          className="spine-canvas" tabIndex={0} role="group" aria-label="书脊排版画布"
          style={{ aspectRatio: `${thickness} / ${BOOK_REFERENCE_HEIGHT}`, height: `${zoom * 100}%` }}
          onPointerDown={start}
          onDoubleClick={() => {
            if (layer?.kind === 'image') onCrop(selected)
          }}
          onPointerMove={event => {
            const gesture = drag.current
            if (gesture?.pointer === event.pointerId) setPreview(dragged(event, gesture))
          }}
          onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={keyDown}
        >
          <SpineRenderer design={visible} itemId={draft.itemId}>
            {box && <>
              {preview && box.cx === thickness / 2 && (
                <line x1={box.cx} x2={box.cx} y1={bounds.top} y2={bounds.bottom}
                  stroke="#e13883" strokeDasharray="3 2" pointerEvents="none" />
              )}
              <rect x={box.x} y={box.y} width={box.width} height={box.height}
                stroke="#146ce0" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none" pointerEvents="none" />
              <g data-layer={selected} data-resize="" transform={`translate(${box.x + box.width} ${box.y + box.height})`}>
                <circle r="8" fill="transparent" />
                <circle r="3.4" stroke="#146ce0" fill="white" />
              </g>
            </>}
          </SpineRenderer>
        </div>
      </div>
    </section>
  )
}

function SizeControl({ label, min, max, value, change }: {
  label: string; min: number; max: number; value: number; change: (value: number) => void
}) {
  const [typing, setTyping] = useState<string | null>(null)
  return (
    <div className="spine-size">
      <span>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} value={value}
        onChange={event => change(event.target.valueAsNumber)} />
      <input type="number" aria-label={`${label}数值`} min={min} max={max} value={typing ?? value}
        onChange={event => {
          setTyping(event.target.value)
          if (event.target.validity.valid && event.target.value) change(event.target.valueAsNumber)
        }}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onBlur={event => {
          const number = event.currentTarget.valueAsNumber
          if (Number.isFinite(number) && number !== value) change(Math.min(max, Math.max(min, Math.round(number))))
          setTyping(null)
        }} />
    </div>
  )
}

function ColorPalette({ draft, field }: { draft: Draft; field: 'background' | 'mark_color' }) {
  const { design, selected } = draft
  const label = field === 'background' ? '底色' : '标识颜色'
  const colors = field === 'background'
    ? ['#ffffff', '#f8edd2', '#fdd7d8', '#d4e6f8', '#cae7db', '#233b53']
    : [DEFAULT_MARK_COLOR, '#17212b', '#ffffff', '#bb403e', '#94632a']
  const value = design[field] ?? DEFAULT_MARK_COLOR
  return (
    <div className="spine-palette">
      <label>{label} <input type="color" value={value} onChange={event =>
        draft.change({ ...design, [field]: event.target.value }, selected, field)} /></label>
      {colors.map(color => (
        <button type="button" key={color} aria-label={`${label} ${color}`}
          aria-pressed={value === color} style={{ background: color }}
          onClick={() => draft.change({ ...design, [field]: color })} />
      ))}
    </div>
  )
}

export default function SpineEditor({ draft, onInsert, onCrop, onCopySpine }: {
  draft: Draft
  onInsert: () => void
  onCrop: (index: number) => void
  onCopySpine: (trigger: HTMLButtonElement) => void
}) {
  const { design, selected, replace } = draft
  const layer = design.layers[selected]
  function addLabel() {
    const count = design.layers.filter(item => item.kind === 'text').length
    const y = 0.9 - (Math.max(0, count - 1) % 5) * 0.06
    draft.append([{
      kind: 'text', text: '标签', x: 0.5, y, vertical: false, size: 16, color: '#162d41', bold: false,
    }])
  }
  return (
    <>
      <SpineCanvas draft={draft} onCrop={onCrop} onCopySpine={onCopySpine} />
      <section className="spine-panel" onBlur={draft.endGroup} onPointerUp={draft.endGroup}>
        <header>
          <strong>书脊设置</strong>
          <button type="button" disabled={!draft.canUndo} onClick={draft.undo}>撤销</button>
          <button type="button" disabled={!draft.canRedo} onClick={draft.redo}>重做</button>
          <button type="button" onClick={draft.reset} title="恢复初始排版">重置</button>
        </header>
        <ColorPalette draft={draft} field="background" />
        <ColorPalette draft={draft} field="mark_color" />
        <div className="spine-marks" role="group" aria-label="书脊标记显示">
          <label>
            <input
              type="checkbox"
              checked={design.hide_mr_logo === true}
              onChange={event => draft.change({
                ...design,
                hide_mr_logo: event.currentTarget.checked,
              }, selected)}
            />
            隐藏 MR 标志
          </label>
          <label>
            <input
              type="checkbox"
              checked={design.hide_item_id === true}
              onChange={event => draft.change({
                ...design,
                hide_item_id: event.currentTarget.checked,
              }, selected)}
            />
            隐藏 ItemID
          </label>
        </div>
        <SizeControl label="厚度" min={SPINE_DESIGN_MIN_WIDTH} max={SPINE_DESIGN_MAX_WIDTH} value={design.thickness}
          change={thickness => draft.change({ ...design, thickness }, selected, 'thickness')} />
        <div className="spine-add">
          <button type="button" onClick={addLabel}>＋ 添加文字</button>
          <button type="button" onClick={onInsert}>＋ 插入图片</button>
        </div>
        {layer && (
          <div className="spine-properties" key={selected}>
            {layer.kind === 'text' ? <>
              <input type="text" aria-label="文字内容" placeholder="输入文字" value={layer.text}
                onChange={event => replace(selected, { ...layer, text: event.target.value }, 'text')} />
              <div className="spine-actions">
                <button type="button" aria-pressed={layer.vertical} onClick={() => replace(selected, { ...layer, vertical: true })}>竖排</button>
                <button type="button" aria-pressed={!layer.vertical} onClick={() => replace(selected, { ...layer, vertical: false })}>横排</button>
                <button type="button" aria-pressed={layer.bold} onClick={() => replace(selected, { ...layer, bold: !layer.bold })}>粗体</button>
                <label>字色 <input type="color" value={layer.color} onChange={event =>
                  replace(selected, { ...layer, color: event.target.value }, 'color')} /></label>
              </div>
              <SizeControl label="字号" min={SPINE_MIN_FONT} max={SPINE_MAX_FONT} value={layer.size}
                change={size => replace(selected, { ...layer, size }, 'size')} />
            </> : <>
              <button type="button" onClick={() => onCrop(selected)}>裁剪图片</button>
              <SizeControl label="图宽 %" min={8} max={100} value={Math.round(layer.width * 100)}
                change={width => replace(selected, { ...layer, width: width / 100 }, 'width')} />
            </>}
            <div className="spine-actions">
              <button type="button" onClick={() => replace(selected, { ...layer, x: 0.5 })}>居中</button>
              <button type="button" disabled={selected === design.layers.length - 1} onClick={() => draft.reorder(1)}>上移</button>
              <button type="button" disabled={selected === 0} onClick={() => draft.reorder(-1)}>下移</button>
              <button type="button" className="spine-delete" onClick={draft.remove}>删除</button>
            </div>
          </div>
        )}
        <strong>图层 · {design.layers.length}</strong>
        <div className="spine-layers">
          {design.layers.map((item, index) => (
            <button key={index} type="button" aria-pressed={selected === index} onClick={() => draft.select(index)}>
              <span>{item.kind === 'image' ? '图' : '字'}</span>
              {item.kind === 'image' ? `图片 ${index + 1}` : item.text || '空白文字'}
            </button>
          )).reverse()}
        </div>
        <small>选中后拖动位置，拖动蓝色圆点缩放。方向键微调，按住 Shift 加速。</small>
      </section>
    </>
  )
}
