import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MenuAction, MenuPopup, useMenuTrigger } from './index'
import { menuSelectKey, menuSelectState } from './select-state'

type Choice<T> = { value: T; label: string; icon?: ReactNode; description?: string }

export default function MenuSelect<T extends string | number | null>({
  value, options, onChange, label, children, triggerClass, menuClass, align, radio = false,
  placeholder, disabled = false,
}: {
  value: NoInfer<T> | null
  options: readonly Choice<T>[]
  onChange: (value: NoInfer<T>) => void
  label: string
  children?: ReactNode
  placeholder?: string
  disabled?: boolean
  triggerClass?: string
  menuClass?: string
  align?: 'start' | 'end' | 'top'
  radio?: boolean
}) {
  const id = useId()
  const { anchor, open, close, trigger } = useMenuTrigger()
  const [highlight, setHighlight] = useState<T>()
  const scrollToActive = useRef(true)
  const blocked = disabled || !options.length
  const { active, label: selectedLabel } = menuSelectState(options, value, highlight)
  const activeId = active < 0 ? undefined : `${id}-${active}`
  const text = selectedLabel ?? placeholder
  const role = radio ? 'menu' : 'listbox'

  useLayoutEffect(() => {
    if (!anchor) {
      scrollToActive.current = true
      setHighlight(undefined)
    } else if (blocked) {
      close()
    } else if (activeId && scrollToActive.current) {
      document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
    }
  }, [anchor, activeId, blocked])

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Tab') return close()
    const next = menuSelectKey(event.key, active, options.length, !!anchor)
    if (!next) return
    event.preventDefault()
    event.stopPropagation()
    if (next.action === 'select') {
      document.getElementById(`${id}-${next.index}`)?.click()
      return
    }
    scrollToActive.current = true
    setHighlight(options[next.index].value)
    if (!anchor) open(event.currentTarget)
  }

  return <>
    <button type="button" className={triggerClass ?? 'app-menu-select'} aria-label={label}
      role={radio ? undefined : 'combobox'} aria-haspopup={role} disabled={blocked}
      aria-controls={anchor ? id : undefined} aria-activedescendant={anchor ? activeId : undefined}
      onKeyDown={onKeyDown} {...trigger}>
      {children ?? <span title={text}>{text}</span>}
    </button>
    {anchor && !blocked && (
      <MenuPopup id={id} anchor={anchor} onClose={close} role={role} label={label} className={menuClass} align={align}>
        {options.map((option, index) => (
          <MenuAction key={`${typeof option.value}:${option.value}`} id={`${id}-${index}`}
            role={radio ? 'menuitemradio' : 'option'} selected={option.value === value}
            highlighted={option.value === highlight} icon={option.icon} description={option.description}
            onHighlight={hover => {
              scrollToActive.current = false
              setHighlight(hover ? option.value : undefined)
            }}
            onSelect={() => {
              anchor.element.focus({ preventScroll: true })
              if (option.value !== value) onChange(option.value)
            }}>
            {option.label}
          </MenuAction>
        ))}
      </MenuPopup>
    )}
  </>
}
