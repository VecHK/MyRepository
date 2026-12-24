import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MenuAction, MenuPopup, useMenuTrigger } from './index'

type Choice<T> = { value: T; label: string; icon?: ReactNode; description?: string }

export default function MenuSelect<T extends string>({
  value, options, onChange, label, children, triggerClass, menuClass, align, radio = false,
}: {
  value: T
  options: readonly Choice<T>[]
  onChange(value: T): void
  label: string
  children: ReactNode
  triggerClass: string
  menuClass?: string
  align?: 'start' | 'end' | 'top'
  radio?: boolean
}) {
  const id = useId()
  const { anchor, open, close, trigger } = useMenuTrigger()
  const [highlight, setHighlight] = useState<T | null>(null)
  const scrollToActive = useRef(true)
  const active = highlight ?? value
  const role = radio ? 'menu' : 'listbox'

  useLayoutEffect(() => {
    if (!anchor) {
      scrollToActive.current = true
      setHighlight(null)
    } else if (scrollToActive.current) {
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [anchor, active, id])

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = options.findIndex(option => option.value === active)
    let next = active
    switch (event.key) {
      case 'ArrowUp': next = options[Math.max(0, index - 1)].value; break
      case 'ArrowDown': next = options[Math.min(options.length - 1, index + 1)].value; break
      case 'Home': next = options[0].value; break
      case 'End': next = options[options.length - 1].value; break
      case 'Enter':
      case ' ':
        if (anchor) document.getElementById(`${id}-${active}`)?.click()
        break
      case 'Tab': close(); return
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    scrollToActive.current = true
    setHighlight(next)
    if (!anchor) open(event.currentTarget)
  }

  return <>
    <button type="button" className={triggerClass} aria-label={label} role={radio ? undefined : 'combobox'}
      aria-haspopup={role} aria-controls={anchor ? id : undefined} disabled={!options.length}
      aria-activedescendant={anchor ? `${id}-${active}` : undefined} onKeyDown={onKeyDown} {...trigger}>
      {children}
    </button>
    {anchor && (
      <MenuPopup id={id} anchor={anchor} onClose={close} role={role} label={label} className={menuClass} align={align}>
        {options.map(option => (
          <MenuAction key={option.value} id={`${id}-${option.value}`}
            role={radio ? 'menuitemradio' : 'option'} selected={option.value === value}
            highlighted={option.value === highlight} icon={option.icon} description={option.description}
            onHighlight={hover => {
              scrollToActive.current = false
              setHighlight(hover ? option.value : null)
            }}
            onSelect={() => {
              anchor.element.focus({ preventScroll: true })
              onChange(option.value)
            }}>
            {option.label}
          </MenuAction>
        ))}
      </MenuPopup>
    )}
  </>
}
