export type SafeAreaSide = 'top' | 'right' | 'bottom' | 'left'

export function getSafeAreaInset(side: SafeAreaSide): number {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(`--safe-area-inset-${side}`)
  const px = Number.parseFloat(value)
  return Number.isFinite(px) ? px : 0
}
