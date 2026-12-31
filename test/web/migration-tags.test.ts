import { describe, expect, test } from 'vitest'

import {
  MIGRATION_TAGS_STORAGE_KEY,
  read_saved_migration_tags,
  save_migration_tags,
  type MigrationTagStorage,
} from '../../src/web/views/RepositoryMigration/migration-tags'

function memory_storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  const storage: MigrationTagStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  }
  return { storage, values }
}

describe('migration tag memory', () => {
  test('reads only normalized, valid unique tag names from localStorage', () => {
    const { storage } = memory_storage({
      [MIGRATION_TAGS_STORAGE_KEY]: JSON.stringify([
        ' 批次/一 ',
        'Batch',
        ' batch ',
        '',
        'v3_migrated',
        'sys/migrating',
        123,
        '批次/二',
      ]),
    })

    expect(read_saved_migration_tags(storage)).toEqual(['批次/一', 'Batch', '批次/二'])
  })

  test('falls back to no tags for missing or malformed storage values', () => {
    for (const raw of ['not json', '{}', 'null', '"批次"', '[]']) {
      const { storage } = memory_storage({ [MIGRATION_TAGS_STORAGE_KEY]: raw })
      expect(read_saved_migration_tags(storage)).toEqual([])
    }
    expect(read_saved_migration_tags(null)).toEqual([])
  })

  test('saves names as JSON and tolerates unavailable storage', () => {
    const { storage, values } = memory_storage()
    save_migration_tags(storage, ['批次/一', 'Batch'])
    expect(values.get(MIGRATION_TAGS_STORAGE_KEY)).toBe('["批次/一","Batch"]')
    expect(read_saved_migration_tags(storage)).toEqual(['批次/一', 'Batch'])

    expect(() => save_migration_tags(null, ['批次/一'])).not.toThrow()
    expect(() => save_migration_tags({
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded') },
    }, ['批次/一'])).not.toThrow()
  })
})
