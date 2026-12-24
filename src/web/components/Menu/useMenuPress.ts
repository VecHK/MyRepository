import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { finishMenuPress, startMenuPress, trackMenuPress, type MenuPress } from '../../utils/menu-press'

export type MenuPoint = { x: number; y: number }
export type MenuAnchor = {
  element: HTMLElement
  point?: MenuPoint
  press?: MenuPress<HTMLElement>
}

export function menuClickPoint(event: ReactMouseEvent<HTMLElement>): MenuPoint {
  if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY }
  const rect = event.currentTarget.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

export function useContextMenuTrigger(open: (anchor: MenuAnchor) => void, allowTouch = false) {
  const touch = useRef(false)
  const rightPress = useRef(false)
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      touch.current = event.pointerType === 'touch'
      rightPress.current = !touch.current && event.button === 2
      if (!rightPress.current) return
      event.preventDefault()
      open({
        element: event.currentTarget,
        point: { x: event.clientX, y: event.clientY },
        press: startMenuPress<HTMLElement>(event, null, false),
      })
    },
    onContextMenu(event: ReactMouseEvent<HTMLElement>) {
      event.preventDefault()
      event.stopPropagation()
      // The right press already opened the menu. Keep the original start point
      // when the browser emits contextmenu during or after that drag.
      if (rightPress.current && event.button === 2) {
        rightPress.current = false
        return
      }
      if (touch.current && !allowTouch) return
      open({ element: event.currentTarget, point: menuClickPoint(event) })
    },
  }
}

// Pass the initial press through the render that mounts the popup. Subsequent
// presses inside it use exactly the same release path, including across portals.
export function useMenuButton(open: boolean, setAnchor: (anchor: MenuAnchor | null) => void, dragSelect = true) {
  const pressed = useRef(false)
  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    pressed.current = dragSelect && event.pointerType === 'mouse' && event.button === 0
    if (!pressed.current || open) return
    event.currentTarget.focus({ preventScroll: true })
    setAnchor({ element: event.currentTarget, press: startMenuPress<HTMLElement>(event, null, false) })
  }
  function onClick(event: ReactMouseEvent<HTMLElement>) {
    event.stopPropagation()
    if (event.detail && pressed.current) return
    if (open) return setAnchor(null)
    event.currentTarget.focus({ preventScroll: true })
    setAnchor({ element: event.currentTarget })
  }
  return { onPointerDown, onClick, 'aria-expanded': open }
}

export function useMenuTrigger(dragSelect = true) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const trigger = useMenuButton(!!anchor, setAnchor, dragSelect)
  const open = (element: HTMLElement) => setAnchor({ element })
  return { anchor, open, close: () => setAnchor(null), trigger }
}

function optionAt(panel: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest('[data-menu-panel]') !== panel) return null
  return target.closest<HTMLElement>('[data-menu-choice]')
}

export function useMenuPress(
  ref: RefObject<HTMLElement>,
  anchor: MenuAnchor | null,
  close: RefObject<() => void>,
  isForm: boolean,
) {
  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel || !anchor) return
    const trigger = anchor.point ? null : anchor.element
    let press = anchor.press && { ...anchor.press }
    let outsideTouch = false

    const cancel = () => {
      press = undefined
      close.current?.()
    }
    const down = (event: PointerEvent) => {
      if (press && press.pointerId !== event.pointerId) return
      const target = event.target as Node
      press = undefined
      outsideTouch = false
      if (!trigger?.contains(target) && !panel.contains(target)) {
        // Defer touch dismissal to click so it cannot hit a newly exposed control.
        if (event.pointerType === 'touch') outsideTouch = true
        else cancel()
        return
      }
      if (!isForm && event.button === 0 && event.pointerType === 'mouse') {
        press = startMenuPress(event, optionAt(panel, target), true)
      }
    }
    const click = () => { if (outsideTouch) cancel() }
    const move = (event: PointerEvent) => { if (press) trackMenuPress(press, event) }
    const up = (event: PointerEvent) => {
      if (!press || isForm) return
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const option = optionAt(panel, target)
      const action = finishMenuPress(press, event, option)
      if (action === 'ignore') return
      press = undefined
      if (action === 'dismiss') cancel()
      if (action === 'click' && option && !option.matches(':disabled, [aria-disabled="true"]')) {
        option.dispatchEvent(new MouseEvent('click', {
          bubbles: true, cancelable: true, detail: 1, clientX: event.clientX, clientY: event.clientY,
        }))
      }
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || panel.querySelector('[data-menu-panel]')) return
      event.preventDefault()
      event.stopPropagation()
      if (panel.contains(document.activeElement)) trigger?.focus({ preventScroll: true })
      cancel()
    }
    const focus = (event: FocusEvent) => {
      if (!outsideTouch && !panel.contains(event.target as Node) && !trigger?.contains(event.target as Node)) cancel()
    }
    const controller = new AbortController()
    const capture = { capture: true, signal: controller.signal }
    document.addEventListener('pointerdown', down, capture)
    document.addEventListener('click', click, capture)
    document.addEventListener('focusin', focus, capture)
    document.addEventListener('keydown', key, { signal: controller.signal })
    window.addEventListener('pointermove', move, capture)
    window.addEventListener('pointerup', up, capture)
    window.addEventListener('pointercancel', event => {
      if (!press || press.pointerId === event.pointerId) cancel()
    }, capture)
    window.addEventListener('blur', cancel, { signal: controller.signal })
    return () => controller.abort()
  }, [ref, anchor, close, isForm])
}
