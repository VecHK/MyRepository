import { expect, test } from 'vitest'
import {
  activate, closePane, movePane, openPage, paneWidths, resize, restoreLayout, serializeLayout,
} from '../../src/web/workspace/layout'
import { resolvePath } from '../../src/web/workspace/useWorkspace'
import { itemID } from '../../src/shared/item'
import { DEFAULT_LISTING_DATA } from '../../src/web/views/ListingBar/listing-data'

const single = () => restoreLayout('/query/12', null)

test('open at the far right, keep the first route and give duplicate documents stable, independent identities', () => {
  const two = openPage(single(), 'b', '/document/7', true)
  const three = openPage(activate(two, 'main'), 'c', '/document/7', true)
  expect(three.panes.map(p => p.id)).toEqual(['main', 'b', 'c'])
  expect(three.active).toBe('c')
  const next = openPage(three, three.active, '/tags/9')
  expect(next.panes.map(p => p.path)).toEqual(['/query/12', '/document/7', '/tags/9'])
  expect(openPage(next, 'main', '/home').panes[1]).toBe(next.panes[1])
  const four = openPage(next, 'd', '/reading-corner', true)
  expect(openPage(four, 'e', '/home', true)).toBe(four)
  expect(activate(four, 'missing')).toBe(four)
})

test('related items open immediately after the originating pane, including when the same query is open twice', () => {
  const two = openPage(single(), 'middle', '/query/12', true)
  const three = openPage(two, 'last', '/document/7', true)
  const path = '/query/12/related-items/44'
  const result = openPage(three, 'new', path, true, '/query/12', 'middle')
  expect(result.panes.map(p => p.id)).toEqual(['main', 'middle', 'new', 'last'])
  expect(result.active).toBe('new')
  expect(result.panes[0].path).toBe('/query/12')
  expect(result.panes[2]).toMatchObject({ path, back: '/query/12', route: { related_item_id: 44 } })
  expect(openPage(result, 'fifth', path, true, '/query/12', 'middle')).toBe(result)
  expect(openPage(three, 'new', path, true, '/query/12', 'closed')).toBe(three)
  expect(restoreLayout('/query/12', serializeLayout(result))).toEqual(result)
})

test('reordering promotes the new left pane; closing selects a neighbor and keeps the final pane', () => {
  const layout = openPage(openPage(single(), 'b', '/tags', true), 'c', '/document/4', true)
  const moved = movePane(layout, 'c', 'main')
  expect(moved.panes.map(p => p.id)).toEqual(['c', 'main', 'b'])
  expect(moved.panes[0]).toBe(layout.panes[2])
  expect(closePane(layout, 'c').active).toBe('b')
  expect(closePane(moved, 'c').panes[0].path).toBe('/query/12')
  const last = closePane(closePane(moved, 'c'), 'main')
  expect(closePane(last, 'b')).toBe(last)
  expect(last.panes[0].width).toBe(1)
})

test.each(['/import', '/bulk-transform'])('tool %s only opens once and reactivates at capacity', path => {
  const two = openPage(single(), 'b', path, true)
  const three = openPage(two, 'c', '/home', true)
  const four = openPage(three, 'd', '/document/5', true)
  expect(openPage(four, 'e', path, true)).toEqual({ ...four, active: 'b' })
  expect(openPage(four, 'main', path).panes).toBe(four.panes)
  expect(restoreLayout(path, serializeLayout(four)).panes.filter(p => p.path === path)).toHaveLength(1)
})

test('/blobs-clean is a normal pane route: it can be split, duplicated and restored', () => {
  const two = openPage(single(), 'b', '/blobs-clean', true)
  expect(two.panes.map(p => p.path)).toEqual(['/query/12', '/blobs-clean'])
  expect(two.panes[1].route.base).toEqual({ kind: 'blobs_clean' })
  const three = openPage(two, 'c', '/blobs-clean', true)
  expect(three.panes.map(p => p.path)).toEqual(['/query/12', '/blobs-clean', '/blobs-clean'])
  const restored = restoreLayout('/query/12', serializeLayout(three))
  expect(restored.panes.map(p => p.path)).toEqual(['/query/12', '/blobs-clean', '/blobs-clean'])
})

test('divider clamps the neighboring widths, equalizes on reset and overflows narrow screens', () => {
  const layout = openPage(openPage(single(), 'b', '/tags', true), 'c', '/rank', true)
  const widths = paneWidths(layout.panes, 1512)
  expect(widths).toEqual([500, 500, 500])
  const next = resize(layout, 1, widths, -400)
  const changed = paneWidths(next.panes, 1512)
  expect(changed.map(Math.round)).toEqual([500, 320, 680])
  expect(paneWidths(next.panes, 900).map(Math.round)).toEqual([320, 320, 320])
  expect(paneWidths(resize(next, 1, changed, 'equal').panes, 1512).map(Math.round)).toEqual(widths)
})

test('restore widths, secondary subview return path and selection but take the first page from the URL', () => {
  const two = openPage(single(), 'b', '/query/12/gallery-items/7', true, '/query/12')
  const saved = serializeLayout(resize(two, 0, [500, 500], 100))
  const restored = restoreLayout('/rank?rank=💘', saved)
  expect(restored.panes[0].route.base).toEqual({ kind: 'rank', rank: '💘' })
  expect(restored.panes[1]).toMatchObject({ width: 0.4, back: '/query/12', route: { gallery_item_id: 7 } })
  expect(restored.active).toBe('b')
  expect(restoreLayout('/home', '{broken').panes).toHaveLength(1)
  expect(restoreLayout('/home', saved.replace('"b"', '"missing"')).active).toBe('main')
})

test('invalid and deleted query links fall back to an available page', () => {
  const views = [{ id: itemID(9), name: 'A', listing: DEFAULT_LISTING_DATA, index: 0, view_mode: null }]
  expect(resolvePath('/query/8', views)).toBe('/query/9')
  expect(resolvePath('/query/9/related-items/34', views)).toBe('/query/9/related-items/34')
  expect(resolvePath('/query/9', [])).toBe('/home')
  expect(resolvePath('/document/0', views)).toBe('/home')
})
