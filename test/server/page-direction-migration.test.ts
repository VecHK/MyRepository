import fs from 'node:fs'
import vm from 'node:vm'

type MigrateResult = {
  changed: boolean
  reason?: string
  direction?: 'rtl' | 'ltr'
  conflict?: boolean
  attributes?: Record<string, unknown>
}

function load_migrate_attributes(): (attributes: Record<string, unknown>) => MigrateResult {
  const code = fs.readFileSync(
    'scripts/migrate-page-direction.console.js',
    'utf8',
  )
  const window: Record<string, unknown> = {
    location: { origin: 'http://localhost' },
    confirm: () => false,
  }
  vm.runInNewContext(code, {
    window,
    URL,
    console: {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  })
  return window.__pageDirectionMigrationMigrateAttributes as (
    attributes: Record<string, unknown>
  ) => MigrateResult
}

function book_texture(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    mode: 'complete',
    composite_file_id: '1.webp',
    source_file_ids: ['2.jpg'],
    center_x: 0.5,
    spine_width: 0.08,
    face_width: 0.42,
    image_width: 1000,
    image_height: 1200,
    ...extra,
  })
}

test('migration moves legacy direction out of book_texture', () => {
  const migrate = load_migrate_attributes()
  const result = migrate({
    title: 'book',
    book_texture: book_texture({ direction: 'rtl' }),
  })

  expect(result.changed).toBe(true)
  expect(result.direction).toBe('rtl')
  expect(result.attributes?.title).toBe('book')
  expect(result.attributes?.page_direction).toBe('rtl')
  expect(JSON.parse(String(result.attributes?.book_texture)))
    .not.toHaveProperty('direction')
})

test('migration keeps existing page_direction and removes stale config direction', () => {
  const migrate = load_migrate_attributes()
  const result = migrate({
    page_direction: 'ltr',
    book_texture: book_texture({ direction: 'rtl' }),
  })

  expect(result.changed).toBe(true)
  expect(result.conflict).toBe(true)
  expect(result.attributes?.page_direction).toBe('ltr')
  expect(JSON.parse(String(result.attributes?.book_texture)))
    .not.toHaveProperty('direction')
})

test('migration is idempotent when already converted', () => {
  const migrate = load_migrate_attributes()
  const attributes = {
    page_direction: 'rtl',
    book_texture: book_texture(),
  }

  expect(migrate(attributes)).toEqual({
    changed: false,
    reason: 'already-migrated',
  })
  expect(migrate(attributes)).toEqual({
    changed: false,
    reason: 'already-migrated',
  })
})

test('migration skips items without either direction', () => {
  const migrate = load_migrate_attributes()
  expect(migrate({ book_texture: book_texture() })).toEqual({
    changed: false,
    reason: 'no-direction',
  })
  expect(migrate({})).toEqual({
    changed: false,
    reason: 'no-book-texture',
  })
})
