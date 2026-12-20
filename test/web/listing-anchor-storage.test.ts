import {
  load_listing_anchor,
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
