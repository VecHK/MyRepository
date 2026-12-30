import { describe, expect, test } from 'vitest'

import type { MigrationProgress } from '../../src/web/views/RepositoryMigration/migration'
import { migration_progress_percent } from '../../src/web/views/RepositoryMigration/progress'

describe('migration progress percentage', () => {
  test('keeps tag loading and target tag preparation in separate, increasing ranges', () => {
    expect(migration_progress_percent(null)).toBe(0)
    expect(migration_progress_percent({ phase: 'verify' })).toBe(2)

    const tag_progress: MigrationProgress[] = [
      { phase: 'tags', stage: 'source', done: 1, total: 2 },
      { phase: 'tags', stage: 'source', done: 2, total: 2 },
      { phase: 'tags', stage: 'target', done: 1, total: 2 },
      { phase: 'tags', stage: 'target', done: 2, total: 2 },
    ]
    expect(tag_progress.map(migration_progress_percent)).toEqual([4, 6, 9, 12])
  })

  test('maps items, v2 marking and cleanup onto the remaining ranges', () => {
    expect(migration_progress_percent({
      phase: 'items', done: 1, total: 2, title: 'item',
    })).toBe(47)
    expect(migration_progress_percent({
      phase: 'items', done: 2, total: 2, title: 'item',
    })).toBe(82)
    expect(migration_progress_percent({
      phase: 'source_marking', done: 1, total: 2,
    })).toBe(88)
    expect(migration_progress_percent({
      phase: 'source_marking', done: 2, total: 2,
    })).toBe(94)
    expect(migration_progress_percent({
      phase: 'cleanup', done: 1, total: 2,
    })).toBe(97)
    expect(migration_progress_percent({
      phase: 'cleanup', done: 2, total: 2,
    })).toBe(100)
  })

  test('treats a zero-sized phase as complete instead of dividing by zero', () => {
    expect(migration_progress_percent({
      phase: 'tags', stage: 'source', done: 0, total: 0,
    })).toBe(6)
    expect(migration_progress_percent({
      phase: 'cleanup', done: 0, total: 0,
    })).toBe(100)
  })
})
