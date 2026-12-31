import { normalize_extra_migration_tags } from './migration'

export const MIGRATION_TAGS_STORAGE_KEY = 'v2-legacy.v3-migration-extra-tags'

export type MigrationTagStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function browser_migration_tag_storage(): MigrationTagStorage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function read_saved_migration_tags(
  storage: MigrationTagStorage | null,
): string[] {
  if (storage === null) return []
  let parsed: unknown
  try {
    const raw = storage.getItem(MIGRATION_TAGS_STORAGE_KEY)
    if (raw === null) return []
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []

  const names: string[] = []
  for (const value of parsed) {
    if (typeof value !== 'string') continue
    try {
      const normalized = normalize_extra_migration_tags([value])[0]
      if (
        normalized !== undefined
        && !names.some(name => name.toLowerCase() === normalized.toLowerCase())
      ) {
        names.push(normalized)
      }
    } catch {
      // Ignore stale or hand-edited invalid entries.
    }
  }
  return names
}

export function save_migration_tags(
  storage: MigrationTagStorage | null,
  names: readonly string[],
): void {
  if (storage === null) return
  try {
    storage.setItem(MIGRATION_TAGS_STORAGE_KEY, JSON.stringify(names))
  } catch {
    // Remembering this convenience value is optional.
  }
}
