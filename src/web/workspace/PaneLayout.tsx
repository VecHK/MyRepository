import { Fragment, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DndContext, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import { PaneContext, type Workspace } from './useWorkspace'
import { paneWidths, singleton, type Pane } from './layout'
import './workspace.scss'

type Controls = Workspace['controls']

function Divider({ index, widths, adjust }: { index: number; widths: number[]; adjust: Controls['adjust'] }) {
  const start = useRef<{ x: number, widths: number[] } | null>(null)
  return <div className="pane-divider" role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label="调整分栏宽度" onDoubleClick={() => adjust(index, widths, 'equal')}
    onPointerDown={event => {
      if (event.button !== 0) return
      start.current = { x: event.clientX, widths }
      event.currentTarget.setPointerCapture(event.pointerId)
      event.preventDefault()
    }}
    onPointerMove={event => {
      if (start.current) adjust(index, start.current.widths, event.clientX - start.current.x)
    }}
    onLostPointerCapture={() => { start.current = null }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      event.stopPropagation()
      adjust(index, widths, event.key === 'ArrowLeft' ? -20 : 20)
    }} />
}

function PaneHeader({ pane, controls, title, multiple }: {
  pane: Pane; controls: Controls; title: string; multiple: boolean
}) {
  const drag = useDraggable({ id: pane.id, disabled: !multiple })
  const drop = useDroppable({ id: pane.id })
  const canSplit = controls.canSplit(pane.path)
  return <div ref={drop.setNodeRef} className={`pane-header${drop.isOver ? ' is-over' : ''}`}>
    <div className="pane-caption" ref={drag.setNodeRef} {...drag.listeners} title={title}>
      {multiple && <span className="pane-grip" aria-hidden="true">⠿</span>}
      <span>{title}</span>
    </div>
    {!singleton(pane.route) && <button type="button" aria-label="向右分栏" disabled={!canSplit}
      title={canSplit ? '向右分栏' : '最多支持 4 个分栏'} onClick={() => controls.split(pane.path, pane.back)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
        <rect x="1.5" y="2" width="13" height="12" rx="2" /><path d="M8 2v12" />
      </svg>
    </button>}
    {multiple && <button type="button" aria-label={`关闭分栏 ${title}`} title="关闭分栏"
      onClick={() => controls.close(pane.id)}>×</button>}
  </div>
}

function PaneView({ pane, active, controls, width, multiple, title, children }: {
  pane: Pane; active: boolean; controls: Controls; width: number; multiple: boolean; title: string; children: ReactNode
}) {
  const busy = useCallback((reason: string | null) => controls.setBusy(pane.id, reason), [controls, pane.id])
  return <section className="workspace-pane" data-pane-id={pane.id} data-active={active}
    aria-label={title} style={{ width }} onPointerDownCapture={() => controls.focus(pane.id)}
    onFocusCapture={() => controls.focus(pane.id)}>
    <PaneHeader pane={pane} controls={controls} title={title} multiple={multiple} />
    <PaneContext.Provider value={{ pane, active, split: controls.split, canSplit: controls.canSplit, busy }}>
      {children}
    </PaneContext.Provider>
  </section>
}

export function PaneLayout({ workspace, title, children }: {
  workspace: Workspace
  title(pane: Pane): string
  children(pane: Pane): ReactNode
}) {
  const { layout: { panes, active }, controls } = workspace
  const row = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }))
  useLayoutEffect(() => {
    const element = row.current!
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const widths = paneWidths(panes, width)
  useLayoutEffect(() => {
    const target = row.current?.querySelector<HTMLElement>('[data-active="true"]')
    target?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active, panes.map(p => p.id).join(','), width])
  return <div ref={row} className={`workspace-row${panes.length === 1 ? ' is-single' : ''}`}>
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={({ active, over }) => {
      if (over) controls.move(String(active.id), String(over.id))
    }}>
      {panes.map((pane, i) => <Fragment key={pane.id}>
        <PaneView pane={pane} active={active === pane.id} title={title(pane)}
          controls={controls} width={widths[i]} multiple={panes.length > 1}>{children(pane)}</PaneView>
        {i + 1 < panes.length && <Divider index={i} widths={widths} adjust={controls.adjust} />}
      </Fragment>)}
    </DndContext>
  </div>
}
