import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'

export const SEARCH_FOLD_FUNCTION = 'mr_fold_text'

export function fold_search_text(value: string): string {
  return value.normalize('NFC').toLowerCase()
}

/**
 * SQLite's built-in lower() only folds ASCII. Title filters use this
 * deterministic Unicode lowercase helper on both the stored title and the
 * bound search text.
 */
export function register_search_functions(db: DatabaseSync): void {
  db.function(SEARCH_FOLD_FUNCTION, { deterministic: true }, (value: SQLOutputValue): SQLInputValue => (
    typeof value === 'string' ? fold_search_text(value) : value
  ))
}
