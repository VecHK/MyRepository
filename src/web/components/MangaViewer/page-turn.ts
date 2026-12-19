import type {
  ReaderDirection,
  ReaderSpread,
} from './reader-layout'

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
export const PAGE_TURN_SETTLE_BUFFER_MS = 180

export type PageTurnAnimation = {
  origin: 'left' | 'right' | 'center'
  angle: number
}

export type PageTurnTransition = {
  from: ReaderSpread
  to: ReaderSpread
  effect: PageTurnEffect
  delta: -1 | 1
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
