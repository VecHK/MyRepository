import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

import OperationWindow from 'web/components/OperationWindow'
import TabularNumber from 'web/components/TabularNumber'

import { TAR_DOWNLOAD_CONCURRENCY_TICKS } from './download'
import type { TarDownloadSession } from './tar-download-store'
import { computePopoverPosition } from '../../../utils/menu-position'
import './TarDownloadPopover.scss'

const DRAG_VIEWPORT_MARGIN_PX = 8
const DRAG_BODY_CLASS = 'is-tar-download-dragging'

function clamp_popover_position(
  popover: HTMLElement,
  left: number,
  top: number,
): { left: number; top: number } {
  const rect = popover.getBoundingClientRect()
  const max_left = Math.max(
    DRAG_VIEWPORT_MARGIN_PX,
    window.innerWidth - DRAG_VIEWPORT_MARGIN_PX - rect.width,
  )
  const max_top = Math.max(
    DRAG_VIEWPORT_MARGIN_PX,
    window.innerHeight - DRAG_VIEWPORT_MARGIN_PX - rect.height,
  )
  return {
    left: Math.min(Math.max(DRAG_VIEWPORT_MARGIN_PX, left), max_left),
    top: Math.min(Math.max(DRAG_VIEWPORT_MARGIN_PX, top), max_top),
  }
}

export default function TarDownloadPopover({
  session,
  on_cancel,
  on_concurrency_change,
}: {
  session: TarDownloadSession
  on_cancel: () => void
  on_concurrency_change: (concurrency: number) => void
}) {
  const { point, progress, concurrency, status } = session
  const popover_ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const drag_ref = useRef<{
    pointer_id: number
    start_x: number
    start_y: number
    start_left: number
    start_top: number
  } | null>(null)
  const manual_position_ref = useRef(false)
  const [is_dragging, setIsDragging] = useState(false)

  useEffect(() => {
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape' || status !== 'running') {
        return
      }
      event.preventDefault()
      on_cancel()
    }
    window.addEventListener('keydown', on_key_down)
    return () => window.removeEventListener('keydown', on_key_down)
  }, [status, on_cancel])

  useLayoutEffect(() => {
    const popover = popover_ref.current
    if (popover === null) {
      return
    }
    function update_position() {
      if (popover === null) {
        return
      }
      if (manual_position_ref.current) {
        setPosition(current => {
          if (current === null) {
            return current
          }
          const next = clamp_popover_position(popover, current.left, current.top)
          return next.left === current.left && next.top === current.top
            ? current
            : next
        })
        return
      }
      const next = computePopoverPosition({
        trigger: {
          top: point.y,
          left: point.x,
          right: point.x,
          bottom: point.y,
          width: 0,
          height: 0,
        },
        panel: popover.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        preferred_side: 'top',
        gap: 8,
      })
      setPosition(current => (
        current !== null
        && current.left === next.left
        && current.top === next.top
          ? current
          : { left: next.left, top: next.top }
      ))
    }
    update_position()
    window.addEventListener('resize', update_position)
    window.addEventListener('scroll', update_position, true)
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
    }
  }, [point])

  useEffect(() => {
    if (!is_dragging) {
      return
    }
    document.body.classList.add(DRAG_BODY_CLASS)
    return () => document.body.classList.remove(DRAG_BODY_CLASS)
  }, [is_dragging])

  function start_drag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || drag_ref.current !== null) {
      return
    }
    const target = event.target
    if (
      target instanceof Element
      && target.closest('button, input, textarea, select, a, [contenteditable="true"]') !== null
    ) {
      return
    }
    const popover = popover_ref.current
    if (popover === null) {
      return
    }
    const rect = popover.getBoundingClientRect()
    drag_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      start_y: event.clientY,
      start_left: rect.left,
      start_top: rect.top,
    }
    manual_position_ref.current = true
    setIsDragging(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }

  function move_drag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = drag_ref.current
    const popover = popover_ref.current
    if (
      drag === null
      || popover === null
      || event.pointerId !== drag.pointer_id
    ) {
      return
    }
    const next = clamp_popover_position(
      popover,
      drag.start_left + event.clientX - drag.start_x,
      drag.start_top + event.clientY - drag.start_y,
    )
    setPosition(current => (
      current !== null
      && current.left === next.left
      && current.top === next.top
        ? current
        : next
    ))
    event.preventDefault()
  }

  function end_drag(event?: ReactPointerEvent<HTMLDivElement>) {
    const drag = drag_ref.current
    if (
      drag === null
      || (event !== undefined && event.pointerId !== drag.pointer_id)
    ) {
      return
    }
    drag_ref.current = null
    setIsDragging(false)
    if (
      event !== undefined
      && popover_ref.current?.hasPointerCapture?.(event.pointerId)
    ) {
      popover_ref.current.releasePointerCapture(event.pointerId)
    }
  }

  let percent = 0
  if (status === 'done' || progress.phase === 'done') {
    percent = 100
  } else if (progress.phase === 'packing') {
    percent = 99
  } else if (progress.phase === 'downloading' && progress.total > 0) {
    percent = Math.min(
      99,
      Math.floor((progress.completed / progress.total) * 100),
    )
  }

  const style: CSSProperties = position === null
    ? { visibility: 'hidden' }
    : { left: position.left, top: position.top }

  return createPortal(
    <OperationWindow
      ref={popover_ref}
      title="正在导出"
      titleRight={(
        <>
          <TabularNumber value={progress.completed} />
          {' / '}
          <TabularNumber value={progress.total} />
          {' 个文件'}
        </>
      )}
      percentage={percent}
      onClose={on_cancel}
      closeLabel={status === 'running' ? '取消导出' : '关闭导出浮层'}
      progressLabel="导出进度"
      concurrentActions={{
        label: '导出并发',
        slider: {
          ticks: TAR_DOWNLOAD_CONCURRENCY_TICKS,
          value: concurrency,
          onChange: on_concurrency_change,
          disabled: status !== 'running',
          ariaLabel: '导出并发',
        },
      }}
      className={
        is_dragging
          ? 'item-tar-download-popover is-dragging'
          : 'item-tar-download-popover'
      }
      role="dialog"
      aria-label="导出"
      style={style}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => {
        event.stopPropagation()
        start_drag(event)
      }}
      onPointerMove={move_drag}
      onPointerUp={end_drag}
      onPointerCancel={end_drag}
      onLostPointerCapture={end_drag}
    />,
    document.body,
  )
}
