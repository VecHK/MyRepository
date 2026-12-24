import { useEffect } from 'react'

// Mac OS X/macOS blinks the chosen menu item once: roughly 50ms
// unhighlighted, then re-highlighted until the menu closes (~150ms total).
// https://en.wikipedia.org/wiki/Menu_blinking
// https://stackoverflow.com/questions/14522509/cocoa-blinking-item-before-closing-the-menu
export const MENU_CHOICE_FEEDBACK_MS = 150

/**
 * Every menu flavor that had press-drag-release selection keeps the same
 * selectable-item shape (or role) for its choices. Treat these as one family
 * so click and drag selection both get the same confirmation feedback.
 */
const MENU_CHOICE_SELECTOR = [
  '.library-view-menu [role="menuitemradio"]',
  '.float-modal-select-item',
  '.tag-filter-menu-option',
  '.content-policy-option',
  '.library-item-menu--popup [role="menuitem"]',
].join(', ')

const FLASH_GRADIENT = 'linear-gradient(to bottom, hsl(209, 66%, 68%), hsl(220, 55%, 58%))'
const FLASH_BOX_SHADOW = 'inset 0 1px 0px #5277c3, inset 0 2px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 0 rgba(0, 0, 0, 0.14)'
const CLEAR_BACKGROUND = 'rgba(0, 0, 0, 0)'

/**
 * A selected menu item does the native-style single blink before the menu is
 * allowed to close: off for the first third, then highlighted again. The
 * click is intercepted and replayed after the confirmation, so both a normal
 * click and the programmatic click produced by drag selection follow exactly
 * the same path.
 */
export function useMenuChoiceFeedback() {
  useEffect(() => {
    let pending: HTMLElement | null = null
    let replaying: HTMLElement | null = null
    let animation: Animation | null = null
    let timer: number | null = null

    function finish() {
      const item = pending
      const flash = animation
      pending = null
      animation = null
      timer = null
      // A modal may hide by display:none without unmounting, so also reject a
      // menu that was dismissed during the flash.
      if (item === null || !item.isConnected || item.getClientRects().length === 0) {
        flash?.cancel()
        return
      }
      replaying = item
      item.click()
      replaying = null
      flash?.cancel()
    }

    function on_click(event: MouseEvent) {
      if (event.button !== 0) {
        return
      }
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>(MENU_CHOICE_SELECTOR)
        : null
      if (target === null) {
        return
      }
      if (replaying === target) {
        replaying = null
        return
      }

      // Swallow the click while the chosen item is showing its confirmation.
      // Replaying the click after the animation lets the menu item's existing
      // click handler perform the action and close the menu at that point.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (pending !== null) {
        return
      }
      pending = target

      const reduce_motion = (
        typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      )
      if (reduce_motion || typeof target.animate !== 'function') {
        timer = window.setTimeout(finish, 0)
        return
      }

      const text_color = window.getComputedStyle(target).color
      animation = target.animate([
        {
          backgroundColor: CLEAR_BACKGROUND,
          backgroundImage: 'none',
          boxShadow: 'none',
          color: text_color,
          offset: 0,
          easing: 'steps(1, end)',
        },
        {
          backgroundColor: CLEAR_BACKGROUND,
          backgroundImage: FLASH_GRADIENT,
          boxShadow: FLASH_BOX_SHADOW,
          color: '#fff',
          offset: 1 / 3,
        },
        {
          backgroundColor: CLEAR_BACKGROUND,
          backgroundImage: FLASH_GRADIENT,
          boxShadow: FLASH_BOX_SHADOW,
          color: '#fff',
          offset: 1,
        },
      ], {
        duration: MENU_CHOICE_FEEDBACK_MS,
        easing: 'linear',
        fill: 'forwards',
      })
      timer = window.setTimeout(finish, MENU_CHOICE_FEEDBACK_MS)
    }

    document.addEventListener('click', on_click, true)
    return () => {
      document.removeEventListener('click', on_click, true)
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      animation?.cancel()
    }
  }, [])
}
