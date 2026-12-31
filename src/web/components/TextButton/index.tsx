import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react'

import './TextButton.scss'

const BURST_REMOVE_DELAY_MS = 460

type Burst = { id: number; content: ReactNode }

export type TextButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  hoverCursor?: CSSProperties['cursor']
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export const TextButton = forwardRef<HTMLButtonElement, TextButtonProps>(function TextButton({
  hoverCursor = 'pointer',
  disabled = false,
  className,
  style,
  type = 'button',
  onClick,
  children,
  ...rest
}, ref) {
  const [bursts, setBursts] = useState<Burst[]>([])
  const next_burst_id = useRef(0)
  const burst_timers = useRef<Set<number>>(new Set())

  useEffect(() => () => {
    for (const timer of burst_timers.current) window.clearTimeout(timer)
    burst_timers.current.clear()
  }, [])

  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    onClick?.(event)
    if (disabled || prefersReducedMotion()) return
    const id = next_burst_id.current++
    setBursts(current => [...current, { id, content: children }])
    const timer = window.setTimeout(() => {
      burst_timers.current.delete(timer)
      setBursts(current => current.filter(burst => burst.id !== id))
    }, BURST_REMOVE_DELAY_MS)
    burst_timers.current.add(timer)
  }

  return (
    <button
      ref={ref}
      {...rest}
      type={type}
      disabled={disabled}
      className={className === undefined ? 'app-text-button' : `app-text-button ${className}`}
      style={{
        ...style,
        cursor: disabled ? 'not-allowed' : hoverCursor,
      }}
      onClick={handleClick}
    >
      {children}
      {bursts.map(burst => (
        <span key={burst.id} className="app-text-button-burst" aria-hidden="true">
          {burst.content}
        </span>
      ))}
    </button>
  )
})

export default TextButton
