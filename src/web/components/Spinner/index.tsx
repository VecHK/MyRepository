import React, { useEffect, useRef } from 'react'

import styles from './index.module.scss'

export type SpinnerProps = {
  size?: number
  audioVolume?: number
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
const TICK_NOISE_DURATION_S = 0.04
const TICK_HIGH_FREQUENCY_HZ = 2450
const TICK_LOW_FREQUENCY_HZ = 1750
const TICK_FILTER_Q = 1.8
const AUDIO_SILENCE_GAIN = 0.0001
const TICK_VOLUME_RATIO = 0.55
const TICK_ATTACK_DURATION_S = 0.0015
const TICK_RELEASE_DURATION_S = 0.03
const TICK_SOUND_DURATION_S = 0.04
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

const tickNoiseBuffers = new WeakMap<AudioContext, AudioBuffer>()

function getTickNoise(context: AudioContext): AudioBuffer {
  const cached = tickNoiseBuffers.get(context)
  if (cached !== undefined) {
    return cached
  }

  const duration = TICK_NOISE_DURATION_S
  const buffer = context.createBuffer(
    1,
    Math.ceil(context.sampleRate * duration),
    context.sampleRate,
  )
  const data = buffer.getChannelData(0)
  for (let index = 0; index < data.length; index += 1) {
    data[index] = Math.random() * 2 - 1
  }
  tickNoiseBuffers.set(context, buffer)
  return buffer
}

function playTick(context: AudioContext, volume: number, tick: boolean): void {
  const now = context.currentTime
  const source = context.createBufferSource()
  const filter = context.createBiquadFilter()
  const gain = context.createGain()

  source.buffer = getTickNoise(context)
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(tick ? TICK_HIGH_FREQUENCY_HZ : TICK_LOW_FREQUENCY_HZ, now)
  filter.Q.value = TICK_FILTER_Q

  gain.gain.setValueAtTime(AUDIO_SILENCE_GAIN, now)
  gain.gain.linearRampToValueAtTime(Math.max(AUDIO_SILENCE_GAIN, volume * TICK_VOLUME_RATIO), now + TICK_ATTACK_DURATION_S)
  gain.gain.exponentialRampToValueAtTime(AUDIO_SILENCE_GAIN, now + TICK_RELEASE_DURATION_S)

  source.connect(filter)
  filter.connect(gain)
  gain.connect(context.destination)
  source.start(now)
  source.stop(now + TICK_SOUND_DURATION_S)
}

export default function Spinner({
  size,
  audioVolume = 0,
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
  const resolvedSpeed = Math.max(0, sweepSpeed)
  const resolvedDecay = clamp(decay, 0, 1)
  const resolvedVolume = clamp(audioVolume, 0, 1)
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
    const volume = clamp(audioVolume, 0, 1)
    let audioContext: AudioContext | null = null
    let frame = 0
    let lastTime: number | null = null
    let accumulator = 0
    let cursor = -1

    const getAudioContext = (): AudioContext | null => {
      if (volume <= 0) {
        return null
      }

      if (audioContext === null) {
        if (typeof window.AudioContext !== 'function') {
          return null
        }
        try {
          audioContext = new window.AudioContext()
        } catch {
          return null
        }
      }

      if (audioContext.state === 'suspended') {
        void audioContext.resume().catch(() => undefined)
        return null
      }

      if (audioContext.state !== 'running') {
        return null
      }

      return audioContext
    }

    const tickAudio = (tick: boolean) => {
      const context = getAudioContext()
      if (context === null) {
        return
      }
      try {
        playTick(context, volume, tick)
      } catch {
        // 音频不可用时静默降级，不影响动画。
      }
    }

    const resumeAudio = () => {
      if (audioContext !== null && audioContext.state === 'suspended') {
        void audioContext.resume().catch(() => undefined)
      }
    }

    if (volume > 0) {
      window.addEventListener('pointerdown', resumeAudio, true)
      window.addEventListener('keydown', resumeAudio, true)
    }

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
          tickAudio(cursor % TICK_AUDIO_INTERVAL === 0)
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
      window.removeEventListener('pointerdown', resumeAudio, true)
      window.removeEventListener('keydown', resumeAudio, true)
      if (audioContext !== null && audioContext.state !== 'closed') {
        void audioContext.close().catch(() => undefined)
      }
    }
  }, [audioVolume, blockLineCount, decay, sweepSpeed])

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
