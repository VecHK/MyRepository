import {
  DEFAULT_READER_SETTINGS,
  READER_SETTINGS_STORAGE_KEY,
  READER_SETTINGS_VERSION,
  loadReaderSettings,
  parseReaderSettings,
  saveReaderSettings,
  type ReaderSettings,
} from '../../src/web/components/MangaViewer/settings'

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem(key: string) {
      return values.get(key) ?? null
    },
    setItem(key: string, value: string) {
      values.set(key, value)
    },
  }
}

test('returns the default settings for missing or invalid data', () => {
  expect(parseReaderSettings(null)).toEqual(DEFAULT_READER_SETTINGS)
  expect(parseReaderSettings('')).toEqual(DEFAULT_READER_SETTINGS)
  expect(parseReaderSettings('{bad json')).toEqual(DEFAULT_READER_SETTINGS)
  expect(parseReaderSettings(JSON.stringify({ version: 999 }))).toEqual(
    DEFAULT_READER_SETTINGS
  )
})

test('parses the persisted reader settings', () => {
  expect(parseReaderSettings(JSON.stringify({
    version: READER_SETTINGS_VERSION,
    mode: 'page',
    single_page_mode: true,
    offset_page_enabled: true,
  }))).toEqual({
    mode: 'page',
    single_page_mode: true,
    page_background: 'original',
    ink_color: 'original',
    page_turn_effect: 'flip-3d',
  })
})

test('saves and loads settings without a last-read position', () => {
  const storage = createStorage()
  const settings: ReaderSettings = {
    mode: 'page',
    single_page_mode: true,
    page_background: 'paper',
    ink_color: 'blue',
    page_turn_effect: 'none',
  }

  saveReaderSettings(storage, settings)

  const raw = storage.getItem(READER_SETTINGS_STORAGE_KEY)
  expect(raw).not.toBeNull()
  expect(raw).not.toContain('last_read_position')
  expect(raw).not.toContain('offset_page_enabled')
  expect(JSON.parse(raw!)).toEqual({
    version: READER_SETTINGS_VERSION,
    mode: 'page',
    single_page_mode: true,
    page_background: 'paper',
    ink_color: 'blue',
    page_turn_effect: 'none',
  })
  expect(loadReaderSettings(storage)).toEqual(settings)
})

test('falls back to original colors for older settings', () => {
  expect(parseReaderSettings(JSON.stringify({
    version: READER_SETTINGS_VERSION,
    mode: 'page',
    single_page_mode: true,
  }))).toEqual({
    mode: 'page',
    single_page_mode: true,
    page_background: 'original',
    ink_color: 'original',
    page_turn_effect: 'flip-3d',
  })
})

test('falls back safely when localStorage is unavailable', () => {
  const storage = {
    getItem() {
      throw new Error('blocked')
    },
    setItem() {
      throw new Error('blocked')
    },
  }

  expect(loadReaderSettings(storage)).toEqual(DEFAULT_READER_SETTINGS)
  expect(() => saveReaderSettings(storage, DEFAULT_READER_SETTINGS)).not.toThrow()
})
