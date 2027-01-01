import { itemID } from '../shared/item'
import type { ItemID } from '../shared/item'
import { tagID } from '../shared/tag'
import type { TagID } from '../shared/tag'
import {
  DEFAULT_RANK,
  isRankValue,
  type RankValue,
} from './views/RankQuery/query'
import {
  resolveComponentPlaygroundId,
  type ComponentPlaygroundId,
} from './views/ComponentPlayground/registry'

export type AppBaseRoute =
  | { kind: 'home' }
  | { kind: 'viewed' }
  | { kind: 'rank', rank: RankValue }
  | { kind: 'query', view_id: ItemID }
  | { kind: 'document', item_id: ItemID }
  | { kind: 'tags', tag_id: TagID | null }
  | { kind: 'bulk_transform' }
  | { kind: 'import' }
  | { kind: 'blobs_clean' }
  | { kind: 'preferences'; page?: 'integrity' }
  | { kind: 'component_playground'; component?: ComponentPlaygroundId }

export type AppRoute = {
  base: AppBaseRoute
  manga_item_id: ItemID | null
  related_item_id: ItemID | null
  gallery_item_id?: ItemID | null
}

export type AppRouteParse =
  | { kind: 'route', route: AppRoute }
  | { kind: 'root' }
  | { kind: 'query-index' }
  | { kind: 'invalid-manga', base: AppBaseRoute }
  | { kind: 'invalid-related-items', base: AppBaseRoute }
  | { kind: 'invalid-gallery-items', base: AppBaseRoute }
  | { kind: 'invalid' }

function parsePositiveId(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null
  }
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null
  }
  return id
}

function parseItemId(value: string): ItemID | null {
  const id = parsePositiveId(value)
  return id === null ? null : itemID(id)
}

function parseTagId(value: string): TagID | null {
  const id = parsePositiveId(value)
  return id === null ? null : tagID(id)
}

export function getRankFromSearch(search: string): RankValue {
  const value = new URLSearchParams(search).get('rank')
  return isRankValue(value) ? value : DEFAULT_RANK
}

export function buildRankSearch(rank: RankValue): string {
  return new URLSearchParams({ rank }).toString()
}

export function buildDocumentPath(item_id: ItemID): string {
  return `/document/${item_id}`
}

export function buildQueryViewPath(view_id: ItemID): string {
  return `/query/${view_id}`
}

export function buildTagManagerPath(tag_id: TagID | null = null): string {
  return tag_id === null ? '/tags' : `/tags/${tag_id}`
}

export function buildBlobCleanPath(): string {
  return '/blobs-clean'
}

export function buildPreferencesPath(): string {
  return '/preferences'
}

export function buildRepositoryIntegrityPath(): string {
  return '/preferences/integrity'
}

export function buildComponentPlaygroundPath(
  component?: ComponentPlaygroundId | null,
): string {
  return component === undefined || component === null
    ? '/component-playground'
    : `/component-playground/${component}`
}

export function buildBasePath(base: AppBaseRoute): string {
  if (base.kind === 'document') return buildDocumentPath(base.item_id)
  if (base.kind === 'home') {
    return '/home'
  }
  if (base.kind === 'viewed') {
    return '/reading-corner'
  }
  if (base.kind === 'rank') {
    return '/rank'
  }
  if (base.kind === 'tags') {
    return buildTagManagerPath(base.tag_id)
  }
  if (base.kind === 'bulk_transform') {
    return '/bulk-transform'
  }
  if (base.kind === 'import') {
    return '/import'
  }
  if (base.kind === 'blobs_clean') {
    return buildBlobCleanPath()
  }
  if (base.kind === 'preferences') {
    return base.page === 'integrity' ? buildRepositoryIntegrityPath() : buildPreferencesPath()
  }
  if (base.kind === 'component_playground') {
    return buildComponentPlaygroundPath(base.component)
  }
  return buildQueryViewPath(base.view_id)
}

export function buildMangaViewerPath(
  base_path: string,
  item_id: ItemID,
  search = '',
): string {
  const path = `${base_path.replace(/\/+$/, '')}/manga-viewer/${item_id}`
  return search.length > 0 ? `${path}${search}` : path
}

export function buildRelatedItemsPath(
  base_path: string,
  item_id: ItemID,
  search = '',
): string {
  const path = `${base_path.replace(/\/+$/, '')}/related-items/${item_id}`
  return search.length > 0 ? `${path}${search}` : path
}

export function buildGalleryItemsPath(
  base_path: string,
  item_id: ItemID,
  search = '',
): string {
  const path = `${base_path.replace(/\/+$/, '')}/gallery-items/${item_id}`
  return search.length > 0 ? `${path}${search}` : path
}

function parseBase(value: string, search: string): AppBaseRoute | null {
  if (value === '/home') {
    return { kind: 'home' }
  }
  if (value === '/reading-corner') {
    return { kind: 'viewed' }
  }
  if (value === '/rank') {
    return { kind: 'rank', rank: getRankFromSearch(search) }
  }
  if (value === '/tags') {
    return { kind: 'tags', tag_id: null }
  }
  if (value === '/bulk-transform') {
    return { kind: 'bulk_transform' }
  }
  if (value === '/import') {
    return { kind: 'import' }
  }
  if (value === '/blobs-clean') {
    return { kind: 'blobs_clean' }
  }
  if (value === '/preferences') {
    return { kind: 'preferences' }
  }
  if (value === buildRepositoryIntegrityPath()) {
    return { kind: 'preferences', page: 'integrity' }
  }
  // The component playground is a development-only page. Vite replaces DEV
  // with a constant, so production builds omit this route entirely.
  if (import.meta.env.DEV && value === '/component-playground') {
    return { kind: 'component_playground' }
  }
  if (import.meta.env.DEV) {
    const playground_match = value.match(/^\/component-playground\/([^/]+)$/)
    if (playground_match !== null) {
      const component = resolveComponentPlaygroundId(playground_match[1])
      if (component !== null) {
        return { kind: 'component_playground', component }
      }
    }
  }
  const query_match = value.match(/^\/query\/([^/]+)$/)
  if (query_match !== null) {
    const view_id = parseItemId(query_match[1])
    return view_id === null ? null : { kind: 'query', view_id }
  }
  const tags_match = value.match(/^\/tags\/([^/]+)$/)
  if (tags_match !== null) {
    const tag_id = parseTagId(tags_match[1])
    return tag_id === null ? null : { kind: 'tags', tag_id }
  }
  return null
}

export function parseAppRoute(
  pathname: string,
  search: string,
): AppRouteParse {
  const path = pathname.replace(/\/+$/, '') || '/'

  if (path === '/') {
    return { kind: 'root' }
  }
  if (path === '/query') {
    return { kind: 'query-index' }
  }
  const document_match = path.match(/^\/document\/([^/]+)$/)
  if (document_match !== null) {
    const item_id = parseItemId(document_match[1])
    if (item_id === null) return { kind: 'invalid' }
    return {
      kind: 'route',
      route: { base: { kind: 'document', item_id }, manga_item_id: null, related_item_id: null },
    }
  }

  const gallery_items_match = path.match(/^(.*)\/gallery-items\/([^/]+)$/)
  if (gallery_items_match !== null) {
    const base = parseBase(gallery_items_match[1], search)
    if (base === null) {
      return { kind: 'invalid' }
    }
    const gallery_item_id = parseItemId(gallery_items_match[2])
    return gallery_item_id === null
      ? { kind: 'invalid-gallery-items', base }
      : {
          kind: 'route',
          route: {
            base,
            manga_item_id: null,
            related_item_id: null,
            gallery_item_id,
          },
        }
  }

  const related_match = path.match(/^(.*)\/related-items\/([^/]+)$/)
  if (related_match !== null) {
    const base = parseBase(related_match[1], search)
    if (base === null) {
      return { kind: 'invalid' }
    }
    const related_item_id = parseItemId(related_match[2])
    return related_item_id === null
      ? { kind: 'invalid-related-items', base }
      : {
          kind: 'route',
          route: { base, manga_item_id: null, related_item_id },
        }
  }

  const tags_manga = path.match(/^\/tags\/([^/]+)\/manga-viewer\/([^/]+)$/)
  if (tags_manga !== null) {
    const tag_id = parseTagId(tags_manga[1])
    if (tag_id === null) {
      return { kind: 'invalid' }
    }
    const base: AppBaseRoute = { kind: 'tags', tag_id }
    const manga_item_id = parseItemId(tags_manga[2])
    return manga_item_id === null
      ? { kind: 'invalid-manga', base }
      : {
          kind: 'route',
          route: { base, manga_item_id, related_item_id: null },
        }
  }

  const home_manga = path.match(/^\/home\/manga-viewer\/([^/]+)$/)
  if (home_manga !== null) {
    const manga_item_id = parseItemId(home_manga[1])
    return manga_item_id === null
      ? { kind: 'invalid-manga', base: { kind: 'home' } }
      : {
          kind: 'route',
          route: { base: { kind: 'home' }, manga_item_id, related_item_id: null },
        }
  }

  const reading_corner_manga = path.match(/^\/reading-corner\/manga-viewer\/([^/]+)$/)
  if (reading_corner_manga !== null) {
    const manga_item_id = parseItemId(reading_corner_manga[1])
    return manga_item_id === null
      ? { kind: 'invalid-manga', base: { kind: 'viewed' } }
      : {
          kind: 'route',
          route: { base: { kind: 'viewed' }, manga_item_id, related_item_id: null },
        }
  }

  const rank_manga = path.match(/^\/rank\/manga-viewer\/([^/]+)$/)
  if (rank_manga !== null) {
    const base: AppBaseRoute = {
      kind: 'rank',
      rank: getRankFromSearch(search),
    }
    const manga_item_id = parseItemId(rank_manga[1])
    return manga_item_id === null
      ? { kind: 'invalid-manga', base }
      : {
          kind: 'route',
          route: { base, manga_item_id, related_item_id: null },
        }
  }

  const query_manga = path.match(
    /^\/query\/([^/]+)\/manga-viewer\/([^/]+)$/,
  )
  if (query_manga !== null) {
    const view_id = parseItemId(query_manga[1])
    if (view_id === null) {
      return { kind: 'invalid' }
    }
    const base: AppBaseRoute = { kind: 'query', view_id }
    const manga_item_id = parseItemId(query_manga[2])
    return manga_item_id === null
      ? { kind: 'invalid-manga', base }
      : {
          kind: 'route',
          route: { base, manga_item_id, related_item_id: null },
        }
  }

  if (
    path === '/home/manga-viewer' ||
    path === '/reading-corner/manga-viewer' ||
    path === '/rank/manga-viewer' ||
    path === '/query/manga-viewer'
  ) {
    return { kind: 'invalid' }
  }

  const base = parseBase(path, search)
  if (base !== null) {
    return {
      kind: 'route',
      route: { base, manga_item_id: null, related_item_id: null },
    }
  }

  return { kind: 'invalid' }
}

export function normalizeRouterBasename(base_url: string): string {
  const normalized = base_url.replace(/\/+$/, '')
  return normalized === '' ? '/' : normalized
}
