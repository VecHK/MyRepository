import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

import type { Item } from 'server/core/Item'
import SegmentLCDProgress from 'web/components/SegmentLCDProgress'
import TabularNumber from 'web/components/TabularNumber'
import { TicksSlider } from 'web/components/TicksSlider/TicksSlider'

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

const PROGRESS_HEIGHT_PX = 34
const SLIDER_TRACK_WIDTH_PX = 220
const COMPLETE_CLOSE_DELAY_MS = 900

export default function TarDownloadPopover({
  item,
  point,
  on_close,
  preview_progress,
}: {
  item: Item
  point: MenuPoint
  on_close: () => void
  /** Static preview data; provided only by the styling preview page. */
  preview_progress?: TarDownloadProgress
}) {
  const popover_ref = useRef<HTMLDivElement>(null)
  const task_ref = useRef<TarDownloadTask | null>(null)
  const cancelled_ref = useRef(false)
  const completion_timer_ref = useRef<number | null>(null)
  const [concurrency, setConcurrency] = useState<number>(DEFAULT_TAR_DOWNLOAD_CONCURRENCY)
  const [progress, setProgress] = useState<TarDownloadProgress>(preview_progress ?? {
    phase: 'collecting',
    completed: 0,
    total: 0,
  })
  const [status, setStatus] = useState<'running' | 'done' | 'error'>('running')
  const [error_message, setErrorMessage] = useState<string | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useEffect(() => {
    if (preview_progress !== undefined) {
      return
    }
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
  }, [item, preview_progress])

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
      className="item-tar-download-popover"
      role="dialog"
      aria-label="下载为 tar"
      style={style}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      <div className="item-tar-download-header">
        <span className="item-tar-download-title">下载为 tar</span>
        <button
          type="button"
          className="item-tar-download-cancel"
          aria-label={status === 'running' ? '取消下载' : '关闭下载浮层'}
          title={status === 'running' ? '取消下载' : '关闭'}
          onClick={cancel_download}
        >✕</button>
      </div>
      <div className="item-tar-download-status" role="status" aria-live="polite">
        <span>{status_text}</span>
        {show_count && (
          <span className="item-tar-download-count">
            <TabularNumber value={progress.completed} />
            {' / '}
            <TabularNumber value={progress.total} />
            {' 个文件'}
          </span>
        )}
      </div>
      <div
        className="item-tar-download-meter"
        role="progressbar"
        aria-label="tar 下载进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <SegmentLCDProgress progress={percent} height={PROGRESS_HEIGHT_PX} />
      </div>
      <div className="item-tar-download-concurrency">
        <span className="item-tar-download-concurrency-label">并发下载</span>
        <TicksSlider
          ticks={TAR_DOWNLOAD_CONCURRENCY_TICKS}
          value={concurrency}
          onChange={setConcurrency}
          disabled={status !== 'running'}
          ariaLabel="下载并发"
          trackWidth={SLIDER_TRACK_WIDTH_PX}
        />
      </div>
    </div>,
    document.body,
  )
}
