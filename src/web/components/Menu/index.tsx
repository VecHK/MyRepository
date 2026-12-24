import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useMenuChoiceFeedback } from '../../utils/menu-choice-feedback'
import { computeMenuPosition, computePopoverPosition, DEFAULT_MENU_MARGIN_PX } from '../../utils/menu-position'
import { menuClickPoint, useMenuButton, useMenuPress, type MenuAnchor, type MenuPoint } from './useMenuPress'
import './menu.scss'

export { menuClickPoint, useMenuTrigger, useContextMenuTrigger, type MenuPoint, type MenuAnchor } from './useMenuPress'

export function MenuButton({ open, onOpen, onClose, ...props }: {
  open: boolean
  onOpen(anchor: MenuAnchor): void
  onClose(): void
  className: string
  'aria-label': string
  children?: ReactNode
}) {
  const trigger = useMenuButton(open, next => next ? onOpen(next) : onClose())
  return <button type="button" aria-haspopup="menu" {...props} {...trigger}
    onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()} />
}

type Choose = (target: HTMLElement, action: () => void) => void
const ChooseContext = createContext<Choose>((_, action) => action())

type PopupProps = {
  anchor: MenuAnchor | null
  align?: 'start' | 'end' | 'top'
  role?: 'menu' | 'listbox' | 'dialog'
  id?: string
  label?: string
  className?: string
  children: ReactNode
  onClose(): void
}

// A null anchor keeps a filter form mounted while hidden, including any
// incomplete input that hasn't yet been committed to the query.
export function MenuPopup({ anchor, align = 'start', role = 'menu',
  id, label, className = '', children, onClose }: PopupProps) {
  const ref = useRef<HTMLDivElement>(null)
  const feedback = useMenuChoiceFeedback(anchor)
  const isForm = role === 'dialog'
  const close = useRef(onClose)
  close.current = onClose
  useMenuPress(ref, anchor, close, isForm)
  const element = anchor?.element
  const point = anchor?.point
  const parent = element?.closest<HTMLElement>('[data-menu-panel]') ?? document.body

  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel || !element) return
    const pane = element.closest('.workspace-pane')
    const position = () => {
      // A filter form can hide without unmounting its nested select.
      if (!element.getClientRects().length) return close.current()
      const rect = point
        ? { left: point.x, right: point.x, top: point.y, bottom: point.y, width: 0, height: 0 }
        : element.getBoundingClientRect()
      if (!point && (rect.bottom <= 0 || rect.top >= window.innerHeight)) return close.current()
      const bounds = pane?.getBoundingClientRect()
      const left = Math.max(0, bounds?.left ?? 0)
      const top = Math.max(0, bounds?.top ?? 0)
      const right = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth)
      const viewport = { width: right - left, height: window.innerHeight - top }
      const margin = 2 * DEFAULT_MENU_MARGIN_PX
      panel.style.maxWidth = `${Math.max(0, viewport.width - margin)}px`
      if (!isForm) panel.style.maxHeight = `${Math.max(0, viewport.height - margin)}px`
      const trigger = {
        top: rect.top - top, bottom: rect.bottom - top, height: rect.height,
        left: rect.left - left, right: rect.right - left, width: rect.width,
      }
      const menu = panel.getBoundingClientRect()
      const offset = align === 'top'
        ? computePopoverPosition({ trigger, panel: menu, viewport, preferred_side: 'top' })
        : computeMenuPosition({ trigger, menu, viewport, align, gap: point || isForm ? 0 : 4 })
      panel.style.top = `${top + offset.top}px`
      panel.style.left = `${left + offset.left}px`
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(panel)
    observer.observe(element)
    if (pane) observer.observe(pane)
    window.addEventListener('resize', position)
    if (!point) window.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [element, point, align, isForm])

  const choose: Choose = (target, action) => feedback(target, () => {
    onClose()
    action()
  })
  return createPortal(
    <ChooseContext.Provider value={choose}>
      <div ref={ref} id={id} role={role} aria-label={label} data-menu-panel=""
        className={`${isForm ? 'float-modal' : 'app-menu'} ${className}`}
        style={anchor ? undefined : { display: 'none' }}
        onPointerDown={event => event.stopPropagation()}
        onMouseDown={event => {
          if (role === 'listbox') event.preventDefault()
          event.stopPropagation()
        }}
        onTouchStart={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation() }}
        onContextMenu={event => {
          if (!isForm) event.preventDefault()
          event.stopPropagation()
        }}>
        {children}
      </div>
    </ChooseContext.Provider>, parent,
  )
}

export function MenuAction({ children, onSelect, disabled, title, danger, role = 'menuitem',
  id, selected, highlighted, onHighlight, description, icon }: {
  children: ReactNode
  onSelect(point: MenuPoint): void
  disabled?: boolean
  title?: string
  danger?: boolean
  role?: 'menuitem' | 'menuitemradio' | 'option'
  id?: string
  selected?: boolean
  highlighted?: boolean
  onHighlight?(hover: boolean): void
  description?: string
  icon?: ReactNode
}) {
  const choose = useContext(ChooseContext)
  const select = useRef(onSelect)
  select.current = onSelect
  return <button type="button" role={role} id={id} data-menu-choice="" className="app-menu-choice"
    title={title} disabled={disabled} data-danger={danger} data-highlighted={highlighted}
    aria-selected={role === 'option' ? selected : undefined}
    aria-checked={role === 'menuitemradio' ? selected : undefined}
    tabIndex={role === 'option' ? -1 : undefined}
    onMouseEnter={() => onHighlight?.(true)} onMouseMove={() => onHighlight?.(true)}
    onMouseLeave={() => onHighlight?.(false)}
    onClick={event => {
      const point = menuClickPoint(event)
      choose(event.currentTarget, () => select.current(point))
    }}>
    {selected !== undefined && <svg className="app-menu-check" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
      {selected && <path d="m2.5 8.5 3.5 3.4L13.5 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>}
    {icon}
    {description ? <span><strong>{children}</strong><span className="app-menu-description">{description}</span></span> : children}
  </button>
}
