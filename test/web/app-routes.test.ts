import { itemID } from '../../src/shared/item'
import { tagID } from '../../src/server/legacy/core/Tag'
import {
  buildBasePath,
  buildBlobCleanPath,
  buildComponentPlaygroundPath,
  buildGalleryItemsPath,
  buildMangaViewerPath,
  buildPreferencesPath,
  buildQueryViewPath,
  buildRelatedItemsPath,
  buildTagManagerPath,
  getRankFromSearch,
  normalizeRouterBasename,
  parseAppRoute,
} from '../../src/web/app-routes'

test('parses base routes', () => {
  expect(parseAppRoute('/reading-corner', '')).toEqual({
    kind: 'route',
    route: { base: { kind: 'viewed' }, manga_item_id: null, related_item_id: null },
  })
  expect(parseAppRoute('/home', '')).toEqual({
    kind: 'route',
    route: { base: { kind: 'home' }, manga_item_id: null, related_item_id: null },
  })
  expect(parseAppRoute('/rank', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'rank', rank: '💘💘💘' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/query/865', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'query', view_id: itemID(865) },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/tags', '')).toEqual({
    kind: 'route',
    route: { base: { kind: 'tags', tag_id: null }, manga_item_id: null, related_item_id: null },
  })
  expect(parseAppRoute('/tags/12', '')).toEqual({
    kind: 'route',
    route: { base: { kind: 'tags', tag_id: tagID(12) }, manga_item_id: null, related_item_id: null },
  })
  expect(parseAppRoute('/bulk-transform', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'bulk_transform' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/import', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'import' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/blobs-clean', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'blobs_clean' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/blobs-clean/', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'blobs_clean' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/preferences', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'preferences' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/preferences/', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'preferences' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/component-playground', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'component_playground' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/component-playground/', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'component_playground' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/component-playground/layout-dialog', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'component_playground', component: 'layout-dialog' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/component-playground/LayoutDialog', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'component_playground', component: 'layout-dialog' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/component-playground/operation-window/', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'component_playground', component: 'operation-window' },
      manga_item_id: null,
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/component-playground/extra', '')).toEqual({ kind: 'invalid' })
})

test('parses nested manga viewer routes', () => {
  expect(parseAppRoute('/home/manga-viewer/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'home' },
      manga_item_id: itemID(867),
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/reading-corner/manga-viewer/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'viewed' },
      manga_item_id: itemID(867),
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/rank/manga-viewer/867', '?rank=%F0%9F%92%98')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'rank', rank: '💘' },
      manga_item_id: itemID(867),
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/query/865/manga-viewer/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'query', view_id: itemID(865) },
      manga_item_id: itemID(867),
      related_item_id: null,
    },
  })
  expect(parseAppRoute('/tags/12/manga-viewer/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'tags', tag_id: tagID(12) },
      manga_item_id: itemID(867),
      related_item_id: null,
    },
  })
})

test('handles root, query index, trailing slash and invalid routes', () => {
  expect(parseAppRoute('/', '')).toEqual({ kind: 'root' })
  expect(parseAppRoute('/query', '')).toEqual({ kind: 'query-index' })
  expect(parseAppRoute('/home/', '')).toMatchObject({
    kind: 'route',
    route: { base: { kind: 'home' } },
  })
  expect(parseAppRoute('/unknown', '')).toEqual({ kind: 'invalid' })
  expect(parseAppRoute('/viewed', '')).toEqual({ kind: 'invalid' })
  expect(parseAppRoute('/manga-corner', '')).toEqual({ kind: 'invalid' })
  expect(parseAppRoute('/query/not-a-number', '')).toEqual({ kind: 'invalid' })
  expect(parseAppRoute('/reading-corner/manga-viewer/oops', '')).toEqual({
    kind: 'invalid-manga',
    base: { kind: 'viewed' },
  })
  expect(parseAppRoute('/query/865/manga-viewer/oops', '')).toEqual({
    kind: 'invalid-manga',
    base: { kind: 'query', view_id: itemID(865) },
  })
  expect(parseAppRoute('/tags/not-a-number', '')).toEqual({ kind: 'invalid' })
  expect(parseAppRoute('/tags/12/unknown', '')).toEqual({ kind: 'invalid' })
  expect(parseAppRoute('/tags/12/manga-viewer/oops', '')).toEqual({
    kind: 'invalid-manga',
    base: { kind: 'tags', tag_id: tagID(12) },
  })
})

test('builds paths and normalizes rank/base URL', () => {
  expect(buildQueryViewPath(itemID(865))).toBe('/query/865')
  expect(buildMangaViewerPath('/query/865', itemID(867))).toBe(
    '/query/865/manga-viewer/867',
  )
  expect(buildMangaViewerPath('/rank', itemID(867), '?rank=%F0%9F%92%98')).toBe(
    '/rank/manga-viewer/867?rank=%F0%9F%92%98',
  )
  expect(buildTagManagerPath()).toBe('/tags')
  expect(buildTagManagerPath(tagID(12))).toBe('/tags/12')
  expect(buildBasePath({ kind: 'tags', tag_id: tagID(12) })).toBe('/tags/12')
  expect(buildBasePath({ kind: 'bulk_transform' })).toBe('/bulk-transform')
  expect(buildBasePath({ kind: 'import' })).toBe('/import')
  expect(buildBasePath({ kind: 'blobs_clean' })).toBe('/blobs-clean')
  expect(buildBasePath({ kind: 'preferences' })).toBe('/preferences')
  expect(buildBasePath({ kind: 'component_playground' })).toBe('/component-playground')
  expect(buildBasePath({
    kind: 'component_playground',
    component: 'layout-dialog',
  })).toBe('/component-playground/layout-dialog')
  expect(buildBasePath({ kind: 'viewed' })).toBe('/reading-corner')
  expect(buildBlobCleanPath()).toBe('/blobs-clean')
  expect(buildPreferencesPath()).toBe('/preferences')
  expect(buildComponentPlaygroundPath()).toBe('/component-playground')
  expect(buildComponentPlaygroundPath('operation-window'))
    .toBe('/component-playground/operation-window')
  expect(buildMangaViewerPath('/tags/12', itemID(867))).toBe(
    '/tags/12/manga-viewer/867',
  )
  expect(getRankFromSearch('')).toBe('💘💘💘')
  expect(getRankFromSearch('?rank=invalid')).toBe('💘💘💘')
  expect(normalizeRouterBasename('/')).toBe('/')
  expect(normalizeRouterBasename('/app/')).toBe('/app')
})

test('parses related-items overlay routes under every base', () => {
  expect(parseAppRoute('/home/related-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'home' },
      manga_item_id: null,
      related_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/reading-corner/related-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'viewed' },
      manga_item_id: null,
      related_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/rank/related-items/867', '?rank=%F0%9F%92%98')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'rank', rank: '💘' },
      manga_item_id: null,
      related_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/query/865/related-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'query', view_id: itemID(865) },
      manga_item_id: null,
      related_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/tags/related-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'tags', tag_id: null },
      manga_item_id: null,
      related_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/tags/12/related-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'tags', tag_id: tagID(12) },
      manga_item_id: null,
      related_item_id: itemID(867),
    },
  })
})

test('rejects invalid related-items routes and keeps their base for redirects', () => {
  expect(parseAppRoute('/query/865/related-items/oops', '')).toEqual({
    kind: 'invalid-related-items',
    base: { kind: 'query', view_id: itemID(865) },
  })
  expect(parseAppRoute('/query/related-items/867', '')).toEqual({
    kind: 'invalid',
  })
  expect(parseAppRoute('/related-items/867', '')).toEqual({
    kind: 'invalid',
  })
})

test('builds related-items paths and preserves rank search', () => {
  expect(buildRelatedItemsPath('/query/865', itemID(867))).toBe(
    '/query/865/related-items/867',
  )
  expect(buildRelatedItemsPath('/rank', itemID(867), '?rank=%F0%9F%92%98')).toBe(
    '/rank/related-items/867?rank=%F0%9F%92%98',
  )
  expect(buildRelatedItemsPath('/tags/12', itemID(867))).toBe(
    '/tags/12/related-items/867',
  )
})

test('parses gallery-items routes under each base', () => {
  expect(parseAppRoute('/home/gallery-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'home' },
      manga_item_id: null,
      related_item_id: null,
      gallery_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/rank/gallery-items/867', '?rank=%F0%9F%92%98')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'rank', rank: '💘' },
      manga_item_id: null,
      related_item_id: null,
      gallery_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/query/865/gallery-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'query', view_id: itemID(865) },
      manga_item_id: null,
      related_item_id: null,
      gallery_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/tags/12/gallery-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'tags', tag_id: tagID(12) },
      manga_item_id: null,
      related_item_id: null,
      gallery_item_id: itemID(867),
    },
  })
  expect(parseAppRoute('/blobs-clean/gallery-items/867', '')).toEqual({
    kind: 'route',
    route: {
      base: { kind: 'blobs_clean' },
      manga_item_id: null,
      related_item_id: null,
      gallery_item_id: itemID(867),
    },
  })
})

test('rejects invalid gallery-items routes and preserves their base', () => {
  expect(parseAppRoute('/query/865/gallery-items/oops', '')).toEqual({
    kind: 'invalid-gallery-items',
    base: { kind: 'query', view_id: itemID(865) },
  })
  expect(parseAppRoute('/query/gallery-items/867', '')).toEqual({
    kind: 'invalid',
  })
  expect(parseAppRoute('/gallery-items/867', '')).toEqual({
    kind: 'invalid',
  })
})

test('builds gallery-items paths and preserves rank search', () => {
  expect(buildGalleryItemsPath('/query/865', itemID(867))).toBe(
    '/query/865/gallery-items/867',
  )
  expect(buildGalleryItemsPath('/rank', itemID(867), '?rank=%F0%9F%92%98')).toBe(
    '/rank/gallery-items/867?rank=%F0%9F%92%98',
  )
  expect(buildGalleryItemsPath('/tags/12', itemID(867))).toBe(
    '/tags/12/gallery-items/867',
  )
})
