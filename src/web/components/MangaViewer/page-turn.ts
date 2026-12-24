import type {
  ReaderDirection,
  ReaderSpread,
} from './reader-layout'
import type { PageTurnPlan } from './page-turn-layout'

export type PageTurnEffect = 'none' | 'flip-3d'

export type PageTurnEffectOption = {
  value: PageTurnEffect
  label: string
}

export const PAGE_TURN_EFFECT_OPTIONS: ReadonlyArray<PageTurnEffectOption> = [
  { value: 'none', label: '无' },
  { value: 'flip-3d', label: '3D翻页' },
]

export const DEFAULT_PAGE_TURN_EFFECT: PageTurnEffect = 'flip-3d'
export const PAGE_TURN_DURATION_MS = 420
export const PAGE_TURN_ANGLE_DEG = 180

export type PageTurnAnimation = {
  origin: 'left' | 'right' | 'center'
  angle: number
}

export type PageTurnTransition = {
  plan: Exclude<PageTurnPlan, { kind: 'none' }>
  to: ReaderSpread
  phase: 'dragging' | 'settling' | 'returning'
  progress: number
  draw?: (progress: number) => void
}

export type DragSample = { x: number, time: number }

const VELOCITY_WINDOW_MS = 80
const FLICK_SPEED = 0.55
const FLICK_DISTANCE = 24

export function recordDragSample(samples: DragSample[], sample: DragSample) {
  samples.push(sample)
  while (samples.length > 1 && sample.time - samples[0].time > VELOCITY_WINDOW_MS) {
    samples.shift()
  }
}

export function getDragProgress(distance: number, width: number, bound: boolean) {
  const travel = Math.max(0, distance / width)
  // A bound page sweeps two page widths. Invert its projected horizontal motion.
  return bound ? Math.acos(1 - Math.min(2, travel)) / Math.PI : Math.min(1, travel)
}

export function getRelease(distance: number, width: number, progress: number, samples: DragSample[]) {
  const start = samples[0]
  const end = samples[samples.length - 1]
  const velocity = samples.length > 1 && end.time > start.time
    ? (end.x - start.x) / (end.time - start.time)
    : 0
  const finish = velocity > -FLICK_SPEED && (
    distance >= width / 3 || (distance >= FLICK_DISTANCE && velocity >= FLICK_SPEED)
  )
  const remaining = finish ? 1 - progress : progress
  const speed = Math.max(0, finish ? velocity : -velocity)
  const duration = 120 + 260 * remaining / (1 + speed * 0.6)
  return { finish, duration }
}

export function isPageTurnEffect(value: unknown): value is PageTurnEffect {
  return value === 'none' || value === 'flip-3d'
}

export function getPageTurnAnimation(
  direction: ReaderDirection,
  delta: -1 | 1,
): PageTurnAnimation {
  if (delta === 1) {
    return direction === 'rtl'
      ? { origin: 'center', angle: PAGE_TURN_ANGLE_DEG }
      : { origin: 'center', angle: -PAGE_TURN_ANGLE_DEG }
  }
  return direction === 'rtl'
    ? { origin: 'center', angle: -PAGE_TURN_ANGLE_DEG }
    : { origin: 'center', angle: PAGE_TURN_ANGLE_DEG }
}
