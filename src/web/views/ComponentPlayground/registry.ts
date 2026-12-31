export const COMPONENT_PLAYGROUND_COMPONENTS = [
  { id: 'button', name: 'Button' },
  { id: 'flat-button', name: 'FlatButton' },
  { id: 'text-button', name: 'TextButton' },
  { id: 'spinner', name: 'Spinner' },
  { id: 'tabular-number', name: 'TabularNumber' },
  { id: 'led-indicator', name: 'LedIndicator' },
  { id: 'segment-lcd-progress', name: 'SegmentLCDProgress' },
  { id: 'ticks-slider', name: 'TicksSlider' },
  { id: 'menu-select', name: 'MenuSelect' },
  { id: 'window-dialog', name: 'WindowDialog' },
  { id: 'layout-dialog', name: 'LayoutDialog' },
  { id: 'operation-window', name: 'OperationWindow' },
] as const

export type ComponentPlaygroundId =
  (typeof COMPONENT_PLAYGROUND_COMPONENTS)[number]['id']

export const COMPONENT_PLAYGROUND_NAMES = Object.fromEntries(
  COMPONENT_PLAYGROUND_COMPONENTS.map(component => [component.id, component.name]),
) as Record<ComponentPlaygroundId, string>

function normalize_component_name(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
}

const COMPONENT_PLAYGROUND_BY_NAME = new Map<string, ComponentPlaygroundId>()
for (const component of COMPONENT_PLAYGROUND_COMPONENTS) {
  COMPONENT_PLAYGROUND_BY_NAME.set(normalize_component_name(component.id), component.id)
  COMPONENT_PLAYGROUND_BY_NAME.set(normalize_component_name(component.name), component.id)
}

export function resolveComponentPlaygroundId(
  value: string | null | undefined,
): ComponentPlaygroundId | null {
  if (value === null || value === undefined) {
    return null
  }
  let decoded = value
  try {
    decoded = decodeURIComponent(value)
  } catch {
    return null
  }
  return COMPONENT_PLAYGROUND_BY_NAME.get(normalize_component_name(decoded)) ?? null
}
