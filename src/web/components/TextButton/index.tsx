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

type Burst = {
  id: number
  content: ReactNode
  scaleX: number
  scaleY: number
}

type BurstStyle = CSSProperties & {
  '--text-button-burst-scale-x': string
  '--text-button-burst-scale-y': string
}

export type TextButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  hoverCursor?: CSSProperties['cursor']
}

export type TextButtonBurstScale = { x: number; y: number }

export function resolveTextButtonBurstScale(input: {
  width: number
  height: number
}): TextButtonBurstScale {
  const longest = Math.max(input.width, input.height)
  if (longest <= 0) return { x: 1, y: 1 }
  return {
    x: input.width > 0 ? longest / input.width : 1,
    y: input.height > 0 ? longest / input.height : 1,
  }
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
    const button = event.currentTarget
    const rect = button.getBoundingClientRect()
    const button_style = window.getComputedStyle(button)
    const border = {
      left: Number.parseFloat(button_style.borderLeftWidth) || 0,
      right: Number.parseFloat(button_style.borderRightWidth) || 0,
      top: Number.parseFloat(button_style.borderTopWidth) || 0,
      bottom: Number.parseFloat(button_style.borderBottomWidth) || 0,
    }
    const width = Math.max(0, rect.width - border.left - border.right)
    const height = Math.max(0, rect.height - border.top - border.bottom)
    const scale = resolveTextButtonBurstScale({ width, height })
    const id = next_burst_id.current++
    setBursts(current => [...current, {
      id,
      content: children,
      scaleX: scale.x,
      scaleY: scale.y,
    }])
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
        <span
          key={burst.id}
          className="app-text-button-burst"
          aria-hidden="true"
          style={{
            '--text-button-burst-scale-x': `${burst.scaleX}`,
            '--text-button-burst-scale-y': `${burst.scaleY}`,
          } as BurstStyle}
        >
          {burst.content}
        </span>
      ))}
    </button>
  )
})

export default TextButton
