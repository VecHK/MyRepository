import {
  get_listing_anchor_generation,
  load_listing_anchor,
  reset_listing_anchors_for_pane,
  save_listing_anchor,
} from '../../src/web/views/Library/shared/listing-anchor-storage'

function install_session_storage(): Map<string, string> {
  const values = new Map<string, string>()
  const storage = {
    getItem(key: string) {
      return values.get(key) ?? null
    },
    setItem(key: string, value: string) {
      values.set(key, value)
    },
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { sessionStorage: storage },
  })
  return values
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
})

test('listing anchors are stored per query without a loaded count', () => {
  install_session_storage()
  save_listing_anchor('query-a', { item_id: 12, offset: -40 })
  save_listing_anchor('query-b', { item_id: 99, offset: 8 })
  save_listing_anchor('query-a', { item_id: 13, offset: 0 })

  expect(load_listing_anchor('query-a')).toEqual({ item_id: 13, offset: 0 })
  expect(load_listing_anchor('query-b')).toEqual({ item_id: 99, offset: 8 })
  const stored = window.sessionStorage.getItem('library-listing-anchors-v2') ?? ''
  expect(stored).not.toContain('count')
  expect(stored).not.toContain('limit')
})

test('a deleted anchor can be discarded without touching other queries', () => {
  install_session_storage()
  save_listing_anchor('query-a', { item_id: 12, offset: -40 })
  save_listing_anchor('query-b', { item_id: 99, offset: 8 })

  save_listing_anchor('query-a', null)

  expect(load_listing_anchor('query-a')).toBeNull()
  expect(load_listing_anchor('query-b')).toEqual({ item_id: 99, offset: 8 })
})

test('invalid stored anchors are ignored', () => {
  const values = install_session_storage()
  values.set('library-listing-anchors-v2', '{"version":2,"entries":{"q":{"item_id":"x"}}}')

  expect(load_listing_anchor('q')).toBeNull()
})

test('a Grid anchor keeps its visual column across a reload', () => {
  install_session_storage()
  save_listing_anchor('query-grid', {
    item_id: 12,
    offset: -40,
    column_index: 5,
  })

  expect(load_listing_anchor('query-grid')).toEqual({
    item_id: 12,
    offset: -40,
    column_index: 5,
  })
})

test('clearing a pane removes all its query/view anchors and keeps other panes', () => {
  install_session_storage()
  const pane_a_query = JSON.stringify({ pane: 'pane-a', pathname: '/query/1', view: 'grid' })
  const pane_a_tag = JSON.stringify({ pane: 'pane-a', pathname: '/tags/2', view: 'list' })
  const pane_b_query = JSON.stringify({ pane: 'pane-b', pathname: '/query/1', view: 'grid' })
  const pane_b_coverflow = JSON.stringify({ pane: 'pane-b', pathname: '/tags/2', view: 'coverflow' })
  save_listing_anchor(pane_a_query, { item_id: 11, offset: -20 })
  save_listing_anchor(pane_a_tag, { item_id: 12, offset: 4, column_index: 2 })
  save_listing_anchor(pane_b_query, { item_id: 21, offset: 8 })
  save_listing_anchor(pane_b_coverflow, { item_id: 22, offset: 0 })
  const before = get_listing_anchor_generation('pane-a')

  expect(reset_listing_anchors_for_pane('pane-a')).toBe(2)
  expect(get_listing_anchor_generation('pane-a')).toBe(before + 1)
  expect(load_listing_anchor(pane_a_query)).toBeNull()
  expect(load_listing_anchor(pane_a_tag)).toBeNull()
  expect(load_listing_anchor(pane_b_query)).toEqual({ item_id: 21, offset: 8 })
  expect(load_listing_anchor(pane_b_coverflow)).toEqual({ item_id: 22, offset: 0 })
})

test('pane reset preserves unrelated unparseable entries and still bumps the generation', () => {
  const values = install_session_storage()
  const target = JSON.stringify({ pane: 'pane-reset', pathname: '/query/1' })
  const keep = JSON.stringify({ pane: 'pane-keep', pathname: '/query/2' })
  values.set('library-listing-anchors-v2', JSON.stringify({
    version: 2,
    entries: {
      'not-json': { item_id: 1, offset: 0 },
      '{"pane":9}': { item_id: 2, offset: 0 },
      [target]: { item_id: 3, offset: 0 },
      [keep]: { item_id: 4, offset: 0 },
    },
  }))
  const before = get_listing_anchor_generation('pane-reset')

  expect(reset_listing_anchors_for_pane('pane-reset')).toBe(1)
  expect(load_listing_anchor(target)).toBeNull()
  expect(load_listing_anchor(keep)).toEqual({ item_id: 4, offset: 0 })
  expect(get_listing_anchor_generation('pane-reset')).toBe(before + 1)
  const stored = JSON.parse(values.get('library-listing-anchors-v2') ?? '') as {
    entries: Record<string, unknown>
  }
  expect(Object.keys(stored.entries).sort()).toEqual(['{"pane":9}', keep, 'not-json'].sort())
})

test('resetting an empty or unavailable store still invalidates old captures', () => {
  install_session_storage()
  const before = get_listing_anchor_generation('pane-empty')
  expect(reset_listing_anchors_for_pane('pane-empty')).toBe(0)
  expect(get_listing_anchor_generation('pane-empty')).toBe(before + 1)

  Reflect.deleteProperty(globalThis, 'window')
  const offline_before = get_listing_anchor_generation('pane-offline')
  expect(() => reset_listing_anchors_for_pane('pane-offline')).not.toThrow()
  expect(get_listing_anchor_generation('pane-offline')).toBe(offline_before + 1)
})
