import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { buildBasePath, buildQueryViewPath, buildRankSearch, parseAppRoute } from '../app-routes'
import { appAlert } from '../components/WindowDialog'
import { requestAction } from '../api/action'
import { isAxiosError } from 'axios'
import { DEFAULT_RANK } from '../views/RankQuery/query'
import type { QueryView } from '../views/QueryViews/query-view-data'
import type { ListingData } from '../views/ListingBar/listing-data'
import { subscribe_item_deletions } from '../views/Library/shared/item-updates'
import { discardDeleted, protectPendingDrafts } from '../views/Documents/drafts'
import {
  LAYOUT_KEY, MAX_PANES, activate, closePane, existingTool, movePane, openPage,
  page, resize, restoreLayout, serializeLayout, type Layout, type Pane,
} from './layout'

export type Navigation = (path: string | { pathname: string; search: string }, options?: {
  replace?: boolean; state?: unknown
}) => void

export type PaneOpenOutcome = 'navigated' | 'focused' | 'blocked' | 'noop'

export type PaneCommands = {
  pane: Pane
  active: boolean
  canSplit(path: string): boolean
  split(path: string, back?: string, afterId?: string): void
  busy(reason: string | null): void
}
export const PaneContext = createContext<PaneCommands | null>(null)

export function resolvePath(path: string, views: QueryView[]) {
  const [pathname, search = ''] = path.split('?')
  const parsed = parseAppRoute(pathname, search)
  const first = views.length ? buildQueryViewPath(views[0].id) : '/home'
  if (parsed.kind === 'query-index') return first
  if (parsed.kind !== 'route') {
    if (!('base' in parsed)) return '/home'
    return buildBasePath(parsed.base) + (parsed.base.kind === 'rank' && search ? `?${search}` : '')
  }
  const { base } = parsed.route
  if (base.kind === 'query' && !views.some(view => view.id === base.view_id)) return first
  if (base.kind === 'rank') {
    const rank = new URLSearchParams(search).get('rank')
    if (rank !== null && rank !== base.rank) return `${pathname}?${buildRankSearch(DEFAULT_RANK)}`
  }
  return path
}

function savedLayout() {
  try {
    // Browsers may copy sessionStorage from the opener into a new tab.
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (entry?.type === 'navigate' && window.opener) return null
    return sessionStorage.getItem(LAYOUT_KEY)
  } catch { return null }
}

export function useWorkspace(views: QueryView[]) {
  const location = useLocation()
  const navigate = useNavigate()
  const browserPath = location.pathname + location.search
  const [store] = useState(() => createStore<Layout>(() => restoreLayout(resolvePath(browserPath, views), savedLayout())))
  const layout = useStore(store)
  const busy = useRef(new Map<string, string>())
  const listings = useRef(new Map<string, ListingData>())
  const router = useRef(navigate)
  router.current = navigate

  // User commands first update the pane model. Only a changed first path is
  // reflected into browser history. Reordering and closing replace the entry.
  const commit = useCallback((next: Layout, replace = true) => {
    const old = store.getState()
    if (old === next) return
    store.setState(next, true)
    if (old.panes[0].path !== next.panes[0].path) router.current(next.panes[0].path, { replace })
  }, [store])

  const controls = useMemo(() => {
    function blocked(id: string) {
      const reason = busy.current.get(id)
      if (reason) void appAlert(reason)
      return !!reason
    }
    function open(id: string, path: string, replace = false, back?: string): PaneOpenOutcome {
      const current = store.getState()
      const target = page(path)
      const source = current.panes.find(p => p.id === id)
      if (!target || !source) return 'noop'
      const existing = existingTool(current, target.route)
      if (existing && existing.id !== id) {
        commit(activate(current, existing.id))
        return 'focused'
      }
      if (path !== source.path && blocked(id)) return 'blocked'
      const next = openPage(current, id, path, false, back)
      const navigated = next.panes.find(pane => pane.id === id)?.path !== source.path
      commit(next, replace)
      return navigated ? 'navigated' : 'noop'
    }
    function canSplit(path: string) {
      const current = store.getState()
      const target = page(path)
      return !!target && (current.panes.length < MAX_PANES || !!existingTool(current, target.route))
    }
    function split(path: string, back?: string, afterId?: string) {
      const current = store.getState()
      const id = `pane-${Date.now()}-${Math.random().toString(36).slice(2)}`
      commit(openPage(current, id, path, true, back, afterId))
    }
    function close(id: string) {
      if (blocked(id)) return
      listings.current.delete(id)
      commit(closePane(store.getState(), id))
    }
    function focus(id: string) { commit(activate(store.getState(), id)) }
    function move(id: string, over: string) { commit(movePane(store.getState(), id, over)) }
    function adjust(index: number, widths: number[], delta: number | 'equal') {
      commit(resize(store.getState(), index, widths, delta))
    }
    function setBusy(id: string, reason: string | null) {
      if (reason) busy.current.set(id, reason)
      else busy.current.delete(id)
    }
    function importFiles() {
      const current = store.getState()
      const existing = existingTool(current, page('/import')!.route)
      if (existing) focus(existing.id)
      else if (busy.current.has(current.active) && canSplit('/import')) split('/import')
      else open(current.active, '/import')
      return !!existingTool(store.getState(), page('/import')!.route)
    }
    return { open, split, canSplit, close, focus, move, adjust, setBusy, importFiles }
  }, [store, commit])

  useLayoutEffect(() => {
    const current = store.getState()
    const first = current.panes[0]
    const path = resolvePath(browserPath, views)
    let next = current
    if (path !== first.path) {
      const target = page(path)!
      const existing = existingTool(current, target.route)
      if (existing && existing.id !== first.id) {
        next = movePane(current, existing.id, first.id)
      } else if (!busy.current.has(first.id)) {
        next = openPage(current, first.id, path)
      }
      if (next.panes[0].route.manga_item_id) next = activate(next, next.panes[0].id)
    }
    for (const pane of next.panes.slice(1)) {
      const valid = resolvePath(pane.path, views)
      if (valid !== pane.path) next = openPage(next, pane.id, valid)
    }
    if (next !== current) store.setState(next, true)
    if (next.panes[0].path !== browserPath) router.current(next.panes[0].path, { replace: true })
  }, [browserPath, location.key, store, views])

  useEffect(() => {
    // Validate only the pages restored at mount. A delayed result must never
    // redirect a pane the user has since navigated elsewhere.
    let cancelled = false
    for (const pane of store.getState().panes) {
      const { base, related_item_id, gallery_item_id } = pane.route
      const source = related_item_id ?? gallery_item_id
      const id = source ?? (base.kind === 'document' ? base.item_id : base.kind === 'tags' ? base.tag_id : null)
      if (!id) continue
      const fallback = source ? buildBasePath(base) : base.kind === 'tags' ? '/tags' : '/home'
      function redirect() {
        const current = store.getState().panes.find(p => p.id === pane.id)
        if (!cancelled && current?.route === pane.route) controls.open(pane.id, fallback, true)
      }
      void requestAction('getItem', { item_id: id }).then(item => {
        if (!source && ((base.kind === 'document' && item.role !== 'doc') ||
            (base.kind === 'tags' && item.role !== 'tag'))) redirect()
      }).catch(error => {
        if (isAxiosError(error) && error.response?.status === 400) redirect()
      })
    }
    return () => { cancelled = true }
  }, [store, controls])

  useEffect(() => {
    function persist() {
      try { sessionStorage.setItem(LAYOUT_KEY, serializeLayout(store.getState())) } catch { /* optional */ }
    }
    const timer = window.setTimeout(persist, 120)
    window.addEventListener('pagehide', persist)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', persist)
    }
  }, [store, layout])

  useEffect(() => {
    window.addEventListener('beforeunload', protectPendingDrafts)
    const unsubscribe = subscribe_item_deletions(ids => {
      discardDeleted(ids)
      const removed = new Set(ids)
      let next = store.getState()
      for (const p of next.panes) {
        const { base, gallery_item_id, related_item_id, manga_item_id } = p.route
        if (base.kind === 'document' && removed.has(base.item_id)) next = openPage(next, p.id, '/home')
        else if (base.kind === 'tags' && base.tag_id && removed.has(base.tag_id)) next = openPage(next, p.id, '/tags')
        else if ([gallery_item_id, related_item_id, manga_item_id].some(id => id && removed.has(id))) {
          next = openPage(next, p.id, buildBasePath(base))
        }
      }
      commit(next)
    })
    return () => {
      unsubscribe()
      window.removeEventListener('beforeunload', protectPendingDrafts)
    }
  }, [store, commit])

  return { layout, controls, listings: listings.current }
}

export type Workspace = ReturnType<typeof useWorkspace>
