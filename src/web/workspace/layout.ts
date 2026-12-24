import { buildBasePath, parseAppRoute, type AppRoute } from '../app-routes'

export const MAX_PANES = 4
export const MIN_WIDTH = 320
export const DIVIDER = 6
export const LAYOUT_KEY = 'repository-workspace-v1'

export type Pane = {
  id: string
  path: string
  route: AppRoute
  width: number
  back?: string
}
export type Layout = { panes: Pane[]; active: string }

export function page(path: string) {
  const [pathname, query] = path.split('?')
  const search = query ? `?${query}` : ''
  const parsed = parseAppRoute(pathname, search)
  if (parsed.kind !== 'route') return null
  return { path, route: parsed.route }
}

export function singleton(route: AppRoute) {
  if (route.related_item_id || route.gallery_item_id || route.manga_item_id) return false
  return route.base.kind === 'import' || route.base.kind === 'bulk_transform'
}

export function existingTool(layout: Layout, route: AppRoute) {
  if (!singleton(route)) return undefined
  return layout.panes.find(pane => singleton(pane.route) && pane.route.base.kind === route.base.kind)
}

export function normalize(panes: Pane[]) {
  const total = panes.reduce((sum, pane) => sum + pane.width, 0)
  return panes.map(pane => ({ ...pane, width: pane.width / total }))
}

export function restoreLayout(primary: string, saved: string | null): Layout {
  const first = page(primary) ?? page('/home')!
  const initial = { ...first, width: 1, id: 'main' }
  const fallback = { active: initial.id, panes: [initial] }
  if (!saved) return fallback
  try {
    const data = JSON.parse(saved)
    if (!Array.isArray(data.panes) || !data.panes.length) return fallback
    const panes: Pane[] = []
    for (const entry of data.panes.slice(0, MAX_PANES)) {
      const { id, width, path, back } = entry
      if (typeof id !== 'string' || !id || panes.some(p => p.id === id) ||
          !Number.isFinite(width) || width <= 0 || width > 1) return fallback
      const target = !panes.length ? first : typeof path === 'string' && page(path)
      if (!target || existingTool({ panes, active: id }, target.route)) continue
      if (panes.length && target.route.manga_item_id !== null) continue
      panes.push({ id, width, ...target, back: path === target.path && typeof back === 'string' && page(back) ? back : undefined })
    }
    const active = panes.some(p => p.id === data.active) && !first.route.manga_item_id ? data.active : panes[0].id
    return { active, panes: normalize(panes) }
  } catch {
    return fallback
  }
}

export function serializeLayout({ active, panes }: Layout) {
  return JSON.stringify({ active, panes: panes.map(({ id, width, path, back, route }) => ({
    id, width, back, path: route.manga_item_id ? buildBasePath(route.base) + (path.match(/\?.*$/)?.[0] ?? '') : path,
  })) })
}

export function activate(layout: Layout, id: string): Layout {
  return layout.active === id || !layout.panes.some(p => p.id === id) ? layout : { ...layout, active: id }
}

export function openPage(
  layout: Layout, id: string, path: string, split = false, back?: string, afterId?: string,
): Layout {
  const target = page(path)
  if (!target) return layout
  const existing = existingTool(layout, target.route)
  if (existing && (split || existing.id !== id)) return activate(layout, existing.id)
  if (split) {
    const count = layout.panes.length
    if (count >= MAX_PANES) return layout
    const source = afterId === undefined ? count - 1 : layout.panes.findIndex(p => p.id === afterId)
    if (source < 0) return layout
    const panes = [...layout.panes]
    panes.splice(source + 1, 0, { ...target, id, width: 1 / count, back })
    return { active: id, panes: normalize(panes) }
  }
  const current = layout.panes.find(p => p.id === id)
  if (!current || current.path === path) return layout
  return { ...layout, panes: layout.panes.map(p => p.id === id ? { ...p, ...target, back } : p) }
}

export function closePane(layout: Layout, id: string): Layout {
  const index = layout.panes.findIndex(pane => pane.id === id)
  if (index < 0 || layout.panes.length === 1) return layout
  const panes = normalize(layout.panes.filter(pane => pane.id !== id))
  const active = layout.active === id || index === 0 ? panes[Math.max(0, index - 1)].id : layout.active
  return { panes, active }
}

export function movePane(layout: Layout, id: string, over: string): Layout {
  const panes = [...layout.panes]
  const from = panes.findIndex(p => p.id === id)
  const to = panes.findIndex(p => p.id === over)
  if (from < 0 || to < 0 || from === to) return layout
  panes.splice(to, 0, ...panes.splice(from, 1))
  return { ...layout, panes }
}

// Freeze undersized columns at their minimum and divide the remaining space
// between the flexible columns. Keep the saved ratios intact on window resize.
export function paneWidths(panes: Pane[], container: number): number[] {
  const count = panes.length
  const widths = panes.map(() => 0)
  let space = Math.max(count * MIN_WIDTH, container - (count - 1) * DIVIDER)
  let remaining = panes.map((_, i) => i)
  while (remaining.length) {
    const total = remaining.reduce((sum, i) => sum + panes[i].width, 0)
    const narrow = remaining.filter(i => space * panes[i].width / total < MIN_WIDTH)
    if (!narrow.length) {
      for (const i of remaining) widths[i] = space * panes[i].width / total
      break
    }
    for (const i of narrow) widths[i] = MIN_WIDTH
    space -= narrow.length * MIN_WIDTH
    remaining = remaining.filter(i => !narrow.includes(i))
  }
  return widths
}

export function resize(layout: Layout, index: number, sizes: number[], delta: number | 'equal'): Layout {
  const pair = sizes[index] + sizes[index + 1]
  if (!Number.isFinite(pair) || sizes.length !== layout.panes.length) return layout
  const widths = [...sizes]
  const left = delta === 'equal' ? pair / 2 : sizes[index] + delta
  widths[index] = Math.min(pair - MIN_WIDTH, Math.max(MIN_WIDTH, left))
  widths[index + 1] = pair - widths[index]
  return { ...layout, panes: normalize(layout.panes.map((p, i) => ({ ...p, width: widths[i] }))) }
}
