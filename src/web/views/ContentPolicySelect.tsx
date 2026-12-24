import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  CONTENT_POLICY_DESCRIPTIONS,
  CONTENT_POLICY_LABELS,
  CONTENT_POLICY_VALUES as policies,
  type ContentPolicy,
} from '../content-policy'
import { computePopoverPosition } from './Library/shared/menu-position'

export default function ContentPolicySelect({ value, onChange }: {
  value: ContentPolicy
  onChange(value: ContentPolicy): void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [highlight, setHighlight] = useState<ContentPolicy | null>(null)
  const open = highlight !== null

  useLayoutEffect(() => {
    const button = trigger.current
    const menu = list.current
    if (!open || !button || !menu) return

    const position = () => {
      const rect = button.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) {
        setHighlight(null)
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
      if (!button.contains(target) && !menu.contains(target)) setHighlight(null)
    }

    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    observer.observe(button)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    return () => {
      observer.disconnect()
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
    setHighlight(null)
    trigger.current?.focus({ preventScroll: true })
    if (policy !== value) onChange(policy)
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = policies.indexOf(highlight ?? value)
    switch (event.key) {
      case 'ArrowUp': setHighlight(policies[Math.max(0, index - 1)]); break
      case 'ArrowDown': setHighlight(policies[Math.min(policies.length - 1, index + 1)]); break
      case 'Home': setHighlight(policies[0]); break
      case 'End': setHighlight(policies[policies.length - 1]); break
      case 'Enter':
      case ' ':
        if (highlight) select(highlight)
        else setHighlight(value)
        break
      case 'Escape':
        if (!open) return
        setHighlight(null)
        break
      case 'Tab': setHighlight(null); return
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return <>
    <button ref={trigger} className="content-policy-trigger" type="button" role="combobox"
      aria-label={`内容策略：${CONTENT_POLICY_LABELS[value]}`} aria-haspopup="listbox"
      aria-controls={open ? id : undefined} aria-expanded={open}
      aria-activedescendant={highlight ? `${id}-${highlight}` : undefined}
      onClick={event => {
        event.currentTarget.focus({ preventScroll: true })
        setHighlight(open ? null : value)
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
        onMouseDown={event => event.preventDefault()}>
        {policies.map(policy => (
          <div role="option" key={policy} id={`${id}-${policy}`} aria-selected={policy === value}
            className="content-policy-option" data-highlighted={highlight === policy}
            onMouseMove={() => setHighlight(policy)} onClick={() => select(policy)}>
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
