import { useState } from 'react'
import type { ChangeEvent, CSSProperties, ReactNode } from 'react'
import './TicksSlider.css'

const DEFAULT_TRACK_WIDTH_PX = 140
const DEFAULT_THUMB_WIDTH_PX = 12

export interface TicksSliderProps<T> {
  ticks: readonly T[]
  value: T
  onChange: (v: T) => void
  onSlideUpdate?: (v: T) => void
  /** 可选：刻度标签渲染函数，默认转为 String */
  renderLabel?: (tick: T, index: number) => ReactNode
  /** 可选：自定义轨道宽度（像素），默认 140 */
  trackWidth?: number
  /** 可选：自定义滑块宽度（像素），默认 12 */
  thumbWidth?: number
  /** 禁用滑块（批量转换运行期间使用） */
  disabled?: boolean
  /** 未使用可见 label 时的无障碍名称 */
  ariaLabel?: string
}

function cssVar(vars: Record<`--${string}`, string | number>) {
  return vars as CSSProperties
}

export function TicksSlider<T>({
  ticks,
  value,
  onChange,
  onSlideUpdate,
  renderLabel,
  trackWidth = DEFAULT_TRACK_WIDTH_PX,
  thumbWidth = DEFAULT_THUMB_WIDTH_PX,
  disabled = false,
  ariaLabel,
}: TicksSliderProps<T>) {
  // 获取当前 value 在 ticks 中的索引
  const targetIndex = ticks.indexOf(value)
  const initialIndex = targetIndex !== -1 ? targetIndex : 0

  // 内部拖拽过程中的临时索引状态
  const [localIndex, setLocalIndex] = useState<number | null>(null)

  // 最终使用的当前显示索引（优先使用拖拽中的临时索引）
  const currentIndex = localIndex !== null ? localIndex : initialIndex

  const totalSteps = Math.max(ticks.length - 1, 1)

  // 计算每个刻度点在轨道上的精确百分比位置
  const getPositionPercent = (index: number) => {
    if (ticks.length <= 1) return '50%'
    const availableWidth = trackWidth - thumbWidth
    const pxOffset = thumbWidth / 2 + (index / totalSteps) * availableWidth
    return `${(pxOffset / trackWidth) * 100}%`
  }

  // 拖拽过程触发
  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (disabled) {
      return
    }
    const newIndex = parseInt(e.target.value, 10)
    setLocalIndex(newIndex)
    if (onSlideUpdate && ticks[newIndex] !== undefined) {
      onSlideUpdate(ticks[newIndex])
    }
  }

  // 放手/抬起事件触发
  const handleRelease = () => {
    if (disabled) {
      return
    }
    if (localIndex !== null) {
      if (ticks[localIndex] !== undefined) {
        onChange(ticks[localIndex])
      }
      setLocalIndex(null) // 清空拖拽状态
    }
  }

  return (
    <div
      className="skeuo-slider-wrapper"
      style={{
        ...cssVar({
          '--slider-thumb-width': `${thumbWidth}px`,
          '--slider-track-width': `${trackWidth}px`
        })
      }}
    >
      {/* 上方刻度线 */}
      <div className="skeuo-ticks">
        {ticks.map((_, idx) => (
          <div
            key={idx}
            className="skeuo-tick"
            style={{ left: getPositionPercent(idx) }}
          />
        ))}
      </div>

      {/* 拟物滑块本体 */}
      <input
        type="range"
        className="skeuo-slider"
        min={0}
        max={ticks.length > 0 ? ticks.length - 1 : 0}
        step={1}
        value={currentIndex}
        onChange={handleInputChange}
        onPointerUp={handleRelease}
        onMouseUp={handleRelease}
        onTouchEnd={handleRelease}
        onKeyUp={handleRelease}
        disabled={disabled}
        aria-label={ariaLabel}
      />

      {/* 下方刻度文字 */}
      <div className="skeuo-labels">
        {ticks.map((val, idx) => (
          <span
            key={idx}
            className="skeuo-label-item"
            style={{ left: getPositionPercent(idx) }}
          >
            {renderLabel ? renderLabel(val, idx) : String(val)}
          </span>
        ))}
      </div>
    </div>
  )
}
