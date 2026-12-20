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
    cancelled = true
    if (frame !== null) {
      window.cancelAnimationFrame(frame)
      frame = null
    }
  }

  function tick() {
    if (cancelled) {
      return
    }
    frames += 1
    const element = document.querySelector<HTMLElement>(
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

  window.addEventListener('wheel', cancel_for_user_input, { passive: true })
  window.addEventListener('touchmove', cancel_for_user_input, { passive: true })
  window.addEventListener('keydown', cancel_for_user_input)
  frame = window.requestAnimationFrame(tick)
  return () => {
    cancelled = true
    window.removeEventListener('wheel', cancel_for_user_input)
    window.removeEventListener('touchmove', cancel_for_user_input)
    window.removeEventListener('keydown', cancel_for_user_input)
    if (frame !== null) {
      window.cancelAnimationFrame(frame)
    }
  }
}
