// Null can be a real choice (all tbr levels) or the absence of a selection
// (new steps). Only undefined means there is no explicit highlight.
export function menuSelectState<T>(
  options: readonly { value: T; label: string }[],
  value: T | null,
  highlight: T | undefined,
) {
  const selected = options.findIndex(option => option.value === value)
  const active = highlight === undefined ? selected : options.findIndex(option => option.value === highlight)
  return { active, label: options[selected]?.label }
}

export function menuSelectKey(key: string, active: number, count: number, open: boolean):
  { action: 'highlight' | 'select'; index: number } | null {
  if (!count) return null
  const last = count - 1
  switch (key) {
    case 'ArrowUp': return { action: 'highlight', index: active < 0 ? last : Math.max(0, active - 1) }
    case 'ArrowDown': return { action: 'highlight', index: Math.min(last, active + 1) }
    case 'Home': return { action: 'highlight', index: 0 }
    case 'End': return { action: 'highlight', index: last }
    case 'Enter':
    case ' ':
      if (open && active >= 0) return { action: 'select', index: active }
      return { action: 'highlight', index: Math.max(0, active) }
    default: return null
  }
}
