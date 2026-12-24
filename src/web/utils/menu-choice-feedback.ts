import { useLayoutEffect, useRef } from 'react'

// The menu owns the pending choice. Dismissing or replacing it cancels the
// action, even if a new popup happens to reuse the same DOM elements.
export function useMenuChoiceFeedback(owner: object | null) {
  const pending = useRef<{ element: HTMLElement; timer: number } | null>(null)
  useLayoutEffect(() => () => {
    if (!pending.current) return
    window.clearTimeout(pending.current.timer)
    delete pending.current.element.dataset.menuBlink
    pending.current = null
  }, [owner])

  return (element: HTMLElement, commit: () => void) => {
    if (pending.current) return
    const duration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 150
    if (duration) element.dataset.menuBlink = 'true'
    const timer = window.setTimeout(() => {
      pending.current = null
      delete element.dataset.menuBlink
      if (element.isConnected && !element.matches(':disabled') && element.getClientRects().length) commit()
    }, duration)
    pending.current = { element, timer }
  }
}
