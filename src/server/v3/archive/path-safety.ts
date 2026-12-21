import {
  REPO_EXPORT_FILE_POOL_DIR,
  REPO_EXPORT_STRUCTURE_PATH,
} from '../../../shared/repo-export'

export const ARCHIVE_STRUCTURE_PATH = REPO_EXPORT_STRUCTURE_PATH
export const ARCHIVE_FILE_POOL_DIR = REPO_EXPORT_FILE_POOL_DIR
export const ARCHIVE_FILE_POOL_PREFIX = `${REPO_EXPORT_FILE_POOL_DIR}/`

// A legacy FileID is a single path segment. Reject path separators, NUL and
// control characters. Dots are allowed (e.g. `20.cover.avif`) but a bare
// `.`/`..` segment is not.
const UNSAFE_FILE_ID_CHARS = /[/\\\u0000-\u001f\u007f]/

export function is_safe_archive_file_id(file_id: string): boolean {
  return (
    file_id.length > 0
    && file_id !== '.'
    && file_id !== '..'
    && !UNSAFE_FILE_ID_CHARS.test(file_id)
  )
}

export function is_safe_file_pool_path(value: string): boolean {
  if (!value.startsWith(ARCHIVE_FILE_POOL_PREFIX)) {
    return false
  }
  return is_safe_archive_file_id(value.slice(ARCHIVE_FILE_POOL_PREFIX.length))
}

export function archive_file_pool_path(file_id: string): string {
  if (!is_safe_archive_file_id(file_id)) {
    throw new Error(`非法的归档 FileID: ${JSON.stringify(file_id)}`)
  }
  return `${ARCHIVE_FILE_POOL_PREFIX}${file_id}`
}

export function archive_file_id_from_path(value: string): string | null {
  if (!is_safe_file_pool_path(value)) {
    return null
  }
  return value.slice(ARCHIVE_FILE_POOL_PREFIX.length)
}
