import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  CONTENT_POLICY_DESCRIPTIONS,
  CONTENT_POLICY_LABELS,
  CONTENT_POLICY_VALUES as policies,
  type ContentPolicy,
} from '../content-policy'
import { computePopoverPosition } from './Library/shared/menu-position'
import { isMenuDragGesture, menuReleaseAction, MENU_PRESS_DRAG_MOVE_PX } from '../utils/menu-press'

function optionAt(target: EventTarget | null, menu: HTMLElement | null) {
  if (!(target instanceof Element) || !menu?.contains(target)) return null
  return target.closest<HTMLElement>('[role="option"]')
}

export default function ContentPolicySelect({ value, onChange }: {
  value: ContentPolicy
  onChange(value: ContentPolicy): void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const press = useRef<{
    pointerId: number
    x: number
    y: number
    startedAt: number
    moved: boolean
    wasOpen: boolean
    option: HTMLElement | null
  } | null>(null)
  const mouseTrigger = useRef(false)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState<ContentPolicy | null>(null)

  function beginPress(event: ReactPointerEvent<HTMLElement>) {
    const mouse = event.pointerType === 'mouse' && event.button === 0
    if (event.currentTarget === trigger.current) mouseTrigger.current = mouse
    if (!mouse) return
    press.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startedAt: Date.now(),
      moved: false,
      wasOpen: open,
      option: optionAt(event.target, list.current),
    }
    if (!open) {
      trigger.current?.focus({ preventScroll: true })
      setHighlight(null)
      setOpen(true)
    }
  }

  useLayoutEffect(() => {
    const button = trigger.current
    const menu = list.current
    if (!open || !button || !menu) return

    const position = () => {
      const rect = button.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) {
        setOpen(false)
        return
      }
      const { top, left } = computePopoverPosition({
        trigger: rect,
        panel: menu.getBoundingClientRect(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
        preferred_side: 'top',
      })
      menu.style.top = `${top}px`
      menu.style.left = `${left}px`
    }
    const dismiss = (event: Event) => {
      const target = event.target as Node
      if (!button.contains(target) && !menu.contains(target)) setOpen(false)
    }
    const move = (event: PointerEvent) => {
      const start = press.current
      if (!start || event.pointerId !== start.pointerId) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MENU_PRESS_DRAG_MOVE_PX) {
        start.moved = true
      }
    }
    const release = (event: PointerEvent) => {
      const start = press.current
      if (!start || event.pointerId !== start.pointerId || event.button !== 0) return
      press.current = null
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const option = optionAt(target, menu)
      const action = menuReleaseAction(start.option, option, start.wasOpen, isMenuDragGesture(start.startedAt, start.moved))
      if (action === 'click') option?.click()
      if (action === 'dismiss') setOpen(false)
    }
    const cancel = () => {
      press.current = null
      setOpen(false)
    }

    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    observer.observe(button)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    return () => {
      press.current = null
      observer.disconnect()
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
    }
  }, [open])

  useLayoutEffect(() => {
    if (highlight) document.getElementById(`${id}-${highlight}`)?.scrollIntoView({ block: 'nearest' })
  }, [highlight, id])

  function select(policy: ContentPolicy) {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
    if (policy !== value) onChange(policy)
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = policies.indexOf(open && highlight ? highlight : value)
    switch (event.key) {
      case 'ArrowUp': setHighlight(policies[Math.max(0, index - 1)]); break
      case 'ArrowDown': setHighlight(policies[Math.min(policies.length - 1, index + 1)]); break
      case 'Home': setHighlight(policies[0]); break
      case 'End': setHighlight(policies[policies.length - 1]); break
      case 'Enter':
      case ' ':
        if (open) select(highlight ?? value)
        else setHighlight(value)
        break
      case 'Escape':
        if (!open) return
        setOpen(false)
        break
      case 'Tab': setOpen(false); return
      default: return
    }
    if (!open) setOpen(true)
    event.preventDefault()
    event.stopPropagation()
  }

  return <>
    <button ref={trigger} className="content-policy-trigger" type="button" role="combobox"
      aria-label={`内容策略：${CONTENT_POLICY_LABELS[value]}`} aria-haspopup="listbox"
      aria-controls={open ? id : undefined} aria-expanded={open}
      aria-activedescendant={open ? `${id}-${highlight ?? value}` : undefined}
      onPointerDown={beginPress}
      onClick={event => {
        // Mouse toggling is handled by the press/release pair above.
        if (event.detail !== 0 && mouseTrigger.current) return
        event.currentTarget.focus({ preventScroll: true })
        setHighlight(null)
        setOpen(!open)
      }}
      onKeyDown={onKeyDown}>
      <span>内容策略</span>
      <strong>{CONTENT_POLICY_LABELS[value]}</strong>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
        <path d="M3 6h10l-5 5z" />
      </svg>
    </button>
    {open && createPortal(
      <div ref={list} id={id} className="content-policy-menu" role="listbox" aria-label="内容策略"
        onPointerDown={beginPress}
        onMouseDown={event => event.preventDefault()}>
        {policies.map(policy => (
          <div role="option" key={policy} id={`${id}-${policy}`} aria-selected={policy === value}
            className="content-policy-option" data-highlighted={highlight === policy}
            onMouseEnter={() => setHighlight(policy)}
            onMouseMove={() => setHighlight(policy)}
            onMouseLeave={() => setHighlight(null)}
            onClick={() => select(policy)}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
              {value === policy && <path d="m2.5 8.5 3.5 3.4L13.5 4" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />}
            </svg>
            <span>
              <strong>{CONTENT_POLICY_LABELS[policy]}</strong>
              <span>{CONTENT_POLICY_DESCRIPTIONS[policy]}</span>
            </span>
          </div>
        ))}
      </div>, document.body,
    )}
  </>
}
