import type { ListingAnchor } from './listing-anchor-storage'

/**
 * After a virtualizer scroll-to-index has brought the anchor row into the
 * rendered window, correct any residual by visual measurement. Virtualizers
 * use estimated row sizes until the row has been measured; a short correction
 * loop settles the anchor at the exact offset that was saved.
 */
export function align_window_to_anchor(
  anchor: ListingAnchor,
  on_done: () => void,
  scroll_target: Window | HTMLElement = window,
): () => void {
  let cancelled = false
  let frame: number | null = null
  let stable_frames = 0
  let frames = 0

  function cancel_for_user_input() {
    if (cancelled) return
    cancelled = true
    if (frame !== null) {
      window.cancelAnimationFrame(frame)
      frame = null
    }
    on_done()
  }

  function tick() {
    if (cancelled) {
      return
    }
    frames += 1
    const root = scroll_target instanceof HTMLElement ? scroll_target : document
    const element = root.querySelector<HTMLElement>(
      `[data-library-item-id="${anchor.item_id}"]`,
    )
    if (element === null) {
      if (frames >= 120) {
        on_done()
        return
      }
      frame = window.requestAnimationFrame(tick)
      return
    }
    const delta = element.getBoundingClientRect().top - anchor.offset
    if (Math.abs(delta) > 0.5) {
      stable_frames = 0
      if (scroll_target === window) {
        window.scrollBy(0, delta)
      } else {
        scroll_target.scrollBy(0, delta)
      }
    } else {
      stable_frames += 1
    }
    if (stable_frames >= 2 || frames >= 120) {
      on_done()
      return
    }
    frame = window.requestAnimationFrame(tick)
  }

  scroll_target.addEventListener('wheel', cancel_for_user_input, { passive: true })
  scroll_target.addEventListener('touchmove', cancel_for_user_input, { passive: true })
  scroll_target.addEventListener('keydown', cancel_for_user_input)
  frame = window.requestAnimationFrame(tick)
  return () => {
    cancelled = true
    scroll_target.removeEventListener('wheel', cancel_for_user_input)
    scroll_target.removeEventListener('touchmove', cancel_for_user_input)
    scroll_target.removeEventListener('keydown', cancel_for_user_input)
    if (frame !== null) {
      window.cancelAnimationFrame(frame)
    }
  }
}
