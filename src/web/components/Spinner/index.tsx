import React, { useEffect, useRef } from 'react'

import {
  createSpinnerAudioController,
  resolveSpinnerAudioVolume,
} from './audio'
import styles from './index.module.scss'

export { resolveSpinnerAudioVolume }

export type SpinnerProps = {
  size?: number
  audioVolume?: number
  mute?: boolean
  blockLineWidth?: number
  blockLineLength?: number
  blockLineRadius?: number
  blockLineDistance?: number
  blockLineCount?: number
  sweepSpeed?: number
  highlightColor?: string
  decay?: number
  decayColor?: string
  className?: string
}

const DEFAULT_BLOCK_LINE_WIDTH = 3
const DEFAULT_BLOCK_LINE_LENGTH = 9
const DEFAULT_BLOCK_LINE_RADIUS = 1.5
const DEFAULT_BLOCK_LINE_DISTANCE = 6
const DEFAULT_BLOCK_LINE_COUNT = 12
const DEFAULT_SWEEP_SPEED = 1000 / 75
const DEFAULT_HIGHLIGHT_COLOR = '#000'
const DEFAULT_DECAY = 0.9
const DEFAULT_DECAY_COLOR = '#e7e7e7'
const MAX_FRAME_DELTA_MS = 100
const MS_PER_SECOND = 1000
const REFERENCE_FRAME_RATE_FPS = 60
const MIN_VISIBLE_INTENSITY = 0.002
const OPACITY_DECIMAL_PLACES = 3
const FULL_ROTATION_DEGREES = 360
const TICK_AUDIO_INTERVAL = 2

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export default function Spinner({
  size,
  audioVolume = 0,
  mute = false,
  blockLineWidth = DEFAULT_BLOCK_LINE_WIDTH,
  blockLineLength = DEFAULT_BLOCK_LINE_LENGTH,
  blockLineRadius = DEFAULT_BLOCK_LINE_RADIUS,
  blockLineDistance = DEFAULT_BLOCK_LINE_DISTANCE,
  blockLineCount = DEFAULT_BLOCK_LINE_COUNT,
  sweepSpeed = DEFAULT_SWEEP_SPEED,
  highlightColor = DEFAULT_HIGHLIGHT_COLOR,
  decay = DEFAULT_DECAY,
  decayColor = DEFAULT_DECAY_COLOR,
  className,
}: SpinnerProps) {
  const svgRef = useRef<SVGSVGElement>(null)

  const lineWidth = Math.max(1, blockLineWidth)
  const lineLength = Math.max(1, blockLineLength)
  const lineDistance = Math.max(0, blockLineDistance)
  const lineRadius = clamp(blockLineRadius, 0, Math.min(lineWidth / 2, lineLength / 2))
  const lineCount = Math.max(1, Math.floor(blockLineCount))
  const resolvedSize = Math.max(1, size ?? 2 * (lineDistance + lineLength))
  const center = resolvedSize / 2
  const lineY = center - lineDistance - lineLength
  const rootClassName = [styles.spinner, className].filter(Boolean).join(' ')

  useEffect(() => {
    const svg = svgRef.current
    if (svg === null) {
      return
    }

    const highlights = Array.from(svg.querySelectorAll<SVGRectElement>('[data-spinner-glow]'))
    if (highlights.length === 0) {
      return
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      for (const highlight of highlights) {
        highlight.setAttribute('opacity', '0')
      }
      return
    }

    const count = highlights.length
    const intensities = new Float32Array(count)
    const speed = Math.max(0, sweepSpeed)
    const decayPerFrame = clamp(decay, 0, 1)
    const audio = createSpinnerAudioController({
      audioVolume,
      mute,
      createAudioContext: () => (
        typeof window.AudioContext === 'function'
          ? new window.AudioContext()
          : null
      ),
      eventTarget: window,
    })
    let frame = 0
    let lastTime: number | null = null
    let accumulator = 0
    let cursor = -1

    const animate = (now: number) => {
      if (lastTime === null) {
        lastTime = now
      }

      const dt = Math.min(MAX_FRAME_DELTA_MS, Math.max(0, now - lastTime))
      lastTime = now

      if (speed > 0) {
        accumulator += (dt / MS_PER_SECOND) * speed
        while (accumulator >= 1) {
          accumulator -= 1
          cursor = (cursor + 1) % count
          intensities[cursor] = 1
          audio.tick(cursor % TICK_AUDIO_INTERVAL === 0)
        }
      }

      const decayFactor = Math.pow(decayPerFrame, dt / (MS_PER_SECOND / REFERENCE_FRAME_RATE_FPS))
      for (let index = 0; index < count; index += 1) {
        const intensity = intensities[index] ?? 0
        const nextIntensity = intensity * decayFactor
        intensities[index] = nextIntensity < MIN_VISIBLE_INTENSITY ? 0 : nextIntensity
        const highlight = highlights[index]
        if (highlight !== undefined) {
          highlight.setAttribute('opacity', (intensities[index] ?? 0).toFixed(OPACITY_DECIMAL_PLACES))
        }
      }

      frame = window.requestAnimationFrame(animate)
    }

    frame = window.requestAnimationFrame(animate)

    return () => {
      window.cancelAnimationFrame(frame)
      audio.dispose()
    }
  }, [audioVolume, blockLineCount, decay, mute, sweepSpeed])

  return (
    <svg
      ref={svgRef}
      className={rootClassName}
      width={resolvedSize}
      height={resolvedSize}
      viewBox={`0 0 ${resolvedSize} ${resolvedSize}`}
      role='status'
      aria-label='加载中'
      focusable='false'
      style={{ overflow: 'visible' }}
    >
      {Array.from({ length: lineCount }, (_, index) => {
        const angle = (FULL_ROTATION_DEGREES / lineCount) * index
        return (
          <g
            key={index}
            transform={`rotate(${angle} ${center} ${center})`}
            data-spinner-line={index}
          >
            <rect
              x={center - lineWidth / 2}
              y={lineY}
              width={lineWidth}
              height={lineLength}
              rx={lineRadius}
              ry={lineRadius}
              fill={decayColor}
            />
            <rect
              data-spinner-glow
              x={center - lineWidth / 2}
              y={lineY}
              width={lineWidth}
              height={lineLength}
              rx={lineRadius}
              ry={lineRadius}
              fill={highlightColor}
              opacity={0}
            />
          </g>
        )
      })}
    </svg>
  )
}
