import {
  DEFAULT_HOME_PREFERENCES,
  HOME_PREFERENCES_STORAGE_KEY,
  HOME_WANT_READ_LEVELS,
  loadHomePreferences,
  parseHomePreferences,
  saveHomePreferences,
} from '../../src/web/views/Home/home-preferences'

test('home preferences parse defaults and invalid values', () => {
  expect(parseHomePreferences(null)).toEqual(DEFAULT_HOME_PREFERENCES)
  expect(parseHomePreferences('not json')).toEqual(DEFAULT_HOME_PREFERENCES)
  expect(parseHomePreferences(JSON.stringify({
    version: 1,
    data: { period: 'month', want_read_sort: 'release_date_asc' },
  }))).toEqual({
    period: 'month',
    want_read_sort: 'release_date_asc',
    want_read_level: null,
    want_read_type: 'all',
    want_read_view: 'front',
  })
})

test('home preferences accept the 60 tbr weight and spine view', () => {
  expect(HOME_WANT_READ_LEVELS).toContain(60)
  expect(parseHomePreferences(JSON.stringify({
    version: 1,
    data: { want_read_level: 60, want_read_view: 'spine' },
  }))).toMatchObject({
    want_read_level: 60,
    want_read_view: 'spine',
  })
  expect(parseHomePreferences(JSON.stringify({
    version: 1,
    data: { want_read_view: 'back' },
  })).want_read_view).toBe('front')
})

test('home preferences save and load', () => {
  let stored: string | null = null
  const storage = {
    getItem: () => stored,
    setItem: (_key: string, value: string) => {
      stored = value
    },
  }
  saveHomePreferences({
    period: 'year',
    want_read_sort: 'release_date_desc',
    want_read_level: 20,
    want_read_type: 'manga',
    want_read_view: 'spine',
  }, storage)
  expect(loadHomePreferences(storage)).toEqual({
    period: 'year',
    want_read_sort: 'release_date_desc',
    want_read_level: 20,
    want_read_type: 'manga',
    want_read_view: 'spine',
  })
  expect(stored).toContain('"version":1')
  expect(HOME_PREFERENCES_STORAGE_KEY).toBe('home-preferences')
})

test('home preferences accept the new three-month and all periods', () => {
  for (const period of ['quarter', 'all'] as const) {
    expect(parseHomePreferences(JSON.stringify({
      version: 1,
      data: { period, want_read_sort: 'update_date_desc' },
    })).period).toBe(period)
  }
})
