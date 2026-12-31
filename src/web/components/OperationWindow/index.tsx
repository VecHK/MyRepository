import {
  forwardRef,
  type ForwardedRef,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type RefAttributes,
} from 'react'

import useMeasure from 'web/hooks/useMeasure'

import SegmentLCDProgress from '../SegmentLCDProgress'
import { TicksSlider, type TicksSliderProps } from '../TicksSlider/TicksSlider'
import './OperationWindow.scss'

const PROGRESS_HEIGHT_PX = 24
const DEFAULT_CONCURRENCY_LABEL = '并发量'
const DEFAULT_CLOSE_LABEL = '关闭操作窗口'
const DEFAULT_PROGRESS_LABEL = '进度'

export type OperationWindowConcurrentActions<Value = any> = {
  /** Label shown before the slider. Defaults to `"并发量"`. */
  label?: string
  slider: TicksSliderProps<Value>
}

export type OperationWindowProps<Value = any> = Omit<
  HTMLAttributes<HTMLDivElement>,
  'title' | 'children'
> & {
  title: ReactNode
  titleRight: ReactNode
  percentage: number
  concurrentActions?: OperationWindowConcurrentActions<Value>
  /** Shows the red close button when provided. */
  onClose?: () => void
  closeLabel?: string
  progressLabel?: string
}

function normalizePercentage(percentage: number): number {
  if (!Number.isFinite(percentage)) {
    return 0
  }
  return Math.min(100, Math.max(0, percentage))
}

function OperationWindowInner<Value>(
  {
    title,
    titleRight,
    percentage,
    concurrentActions,
    onClose,
    closeLabel = DEFAULT_CLOSE_LABEL,
    progressLabel = DEFAULT_PROGRESS_LABEL,
    className,
    ...props
  }: OperationWindowProps<Value>,
  ref: ForwardedRef<HTMLDivElement>,
) {
  const [slider_slot_ref, slider_slot_dimensions] = useMeasure()
  const normalized_percentage = normalizePercentage(percentage)
  const slider_track_width = concurrentActions === undefined
    ? undefined
    : concurrentActions.slider.trackWidth
      ?? (slider_slot_dimensions.width === null
        ? undefined
        : Math.floor(slider_slot_dimensions.width))
  const window_class_name = [
    'operation-window',
    concurrentActions === undefined
      ? 'operation-window--without-concurrent-actions'
      : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div {...props} ref={ref} className={window_class_name}>
      <div className="operation-window-header">
        {onClose !== undefined && (
          <button
            type="button"
            className="operation-window-close"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={onClose}
          >
            <span className="operation-window-close-x" aria-hidden="true">×</span>
          </button>
        )}
        <span className="operation-window-title">{title}</span>
        <span className="operation-window-title-right">{titleRight}</span>
      </div>
      <div
        className="operation-window-progress"
        role="progressbar"
        aria-label={progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={normalized_percentage}
      >
        <SegmentLCDProgress
          progress={normalized_percentage}
          height={PROGRESS_HEIGHT_PX}
          showFrame={false}
        />
      </div>
      {concurrentActions !== undefined && (
        <div className="operation-window-concurrency">
          <span className="operation-window-concurrency-label">
            {concurrentActions.label ?? DEFAULT_CONCURRENCY_LABEL}
          </span>
          <div ref={slider_slot_ref} className="operation-window-slider-slot">
            <TicksSlider
              {...concurrentActions.slider}
              trackWidth={slider_track_width}
            />
          </div>
        </div>
      )}
    </div>
  )
}

type OperationWindowComponent = <Value>(
  props: OperationWindowProps<Value> & RefAttributes<HTMLDivElement>,
) => ReactElement | null

export const OperationWindow = forwardRef(
  OperationWindowInner,
) as OperationWindowComponent

export default OperationWindow
