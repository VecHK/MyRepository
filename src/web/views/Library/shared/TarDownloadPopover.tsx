import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

import type { Item } from 'server/core/Item'
import SegmentLCDProgress from 'web/components/SegmentLCDProgress'
import TabularNumber from 'web/components/TabularNumber'
import { TicksSlider } from 'web/components/TicksSlider/TicksSlider'
import useMeasure from 'web/hooks/useMeasure'

import type { MenuPoint } from '../types'
import {
  DEFAULT_TAR_DOWNLOAD_CONCURRENCY,
  TAR_DOWNLOAD_CONCURRENCY_TICKS,
  start_download_item_as_tar,
  type TarDownloadProgress,
  type TarDownloadTask,
} from './download'
import { computePopoverPosition } from './menu-position'
import './TarDownloadPopover.scss'

const PROGRESS_HEIGHT_PX = 24
const COMPLETE_CLOSE_DELAY_MS = 900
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
  item,
  point,
  on_close,
}: {
  item: Item
  point: MenuPoint
  on_close: () => void
}) {
  const popover_ref = useRef<HTMLDivElement>(null)
  const task_ref = useRef<TarDownloadTask | null>(null)
  const cancelled_ref = useRef(false)
  const completion_timer_ref = useRef<number | null>(null)
  const [concurrency, setConcurrency] = useState<number>(DEFAULT_TAR_DOWNLOAD_CONCURRENCY)
  const [progress, setProgress] = useState<TarDownloadProgress>({
    phase: 'collecting',
    completed: 0,
    total: 0,
  })
  const [status, setStatus] = useState<'running' | 'done' | 'error'>('running')
  const [error_message, setErrorMessage] = useState<string | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [slider_slot_ref, slider_slot_dimensions] = useMeasure()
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
    let active = true
    cancelled_ref.current = false
    const task = start_download_item_as_tar(item, {
      concurrency,
      on_progress: setProgress,
    })
    task_ref.current = task
    if (task === null) {
      setStatus('error')
      setErrorMessage('这个 item 正在下载')
      return
    }
    void task.promise.then(
      () => {
        if (!active || cancelled_ref.current) {
          return
        }
        setProgress(previous => ({ ...previous, phase: 'done' }))
        setStatus('done')
        completion_timer_ref.current = window.setTimeout(() => {
          if (active) {
            on_close()
          }
        }, COMPLETE_CLOSE_DELAY_MS)
      },
      error => {
        if (!active || cancelled_ref.current) {
          return
        }
        console.error('下载 tar 失败', error)
        setStatus('error')
        setErrorMessage(error instanceof Error ? error.message : '下载失败')
      },
    )
    return () => {
      active = false
      cancelled_ref.current = true
      task_ref.current = null
      task?.cancel()
      if (completion_timer_ref.current !== null) {
        window.clearTimeout(completion_timer_ref.current)
        completion_timer_ref.current = null
      }
    }
    // Only start one task per popover; changing the slider updates it separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item])

  useEffect(() => {
    task_ref.current?.set_concurrency(concurrency)
  }, [concurrency])

  useEffect(() => {
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape' || status !== 'running') {
        return
      }
      event.preventDefault()
      cancel_download()
    }
    window.addEventListener('keydown', on_key_down)
    return () => window.removeEventListener('keydown', on_key_down)
  }, [status])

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
  }, [point.x, point.y])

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

  function cancel_download() {
    cancelled_ref.current = true
    task_ref.current?.cancel()
    on_close()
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

  let status_text = '正在收集文件…'
  if (status === 'done') {
    status_text = '下载完成'
  } else if (status === 'error') {
    status_text = error_message ?? '下载失败'
  } else if (progress.phase === 'downloading') {
    status_text = '正在下载'
  } else if (progress.phase === 'packing') {
    status_text = '正在生成 tar…'
  }

  const show_count = status === 'running'
    && progress.phase === 'downloading'
    && progress.total > 0

  const style: CSSProperties = position === null
    ? { visibility: 'hidden' }
    : { left: position.left, top: position.top }

  return createPortal(
    <div
      ref={popover_ref}
      className={
        is_dragging
          ? 'item-tar-download-popover is-dragging'
          : 'item-tar-download-popover'
      }
      role="dialog"
      aria-label="下载为 tar"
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
    >
      <div className="item-tar-download-header">
        <button
          type="button"
          className="item-tar-download-cancel"
          aria-label={status === 'running' ? '取消下载' : '关闭下载浮层'}
          title={status === 'running' ? '取消下载' : '关闭'}
          onClick={cancel_download}
        >
          <span className="item-tar-download-cancel-x" aria-hidden="true">×</span>
        </button>
        <span className="item-tar-download-title">正在下载 tar</span>
        <span className="item-tar-download-count">
          <TabularNumber value={progress.completed} />
          {' / '}
          <TabularNumber value={progress.total} />
          {' 个文件'}
        </span>
      </div>
      <div
        className="item-tar-download-meter"
        role="progressbar"
        aria-label="tar 下载进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <SegmentLCDProgress progress={percent} height={PROGRESS_HEIGHT_PX} showFrame={false} />
      </div>
      <div className="item-tar-download-concurrency">
        <span className="item-tar-download-concurrency-label">并发下载</span>
        <div
          ref={slider_slot_ref}
          className="item-tar-download-slider-slot"
        >
          {slider_slot_dimensions.width !== null && (
            <TicksSlider
              ticks={TAR_DOWNLOAD_CONCURRENCY_TICKS}
              value={concurrency}
              onChange={setConcurrency}
              disabled={status !== 'running'}
              ariaLabel="下载并发"
              trackWidth={Math.floor(slider_slot_dimensions.width)}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
