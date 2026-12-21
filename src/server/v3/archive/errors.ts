export type RepoArchiveErrorCode =
  | 'invalid_archive'
  | 'unsupported_version'
  | 'invalid_json'
  | 'invalid_schema'
  | 'invalid_graph'
  | 'invalid_file_reference'
  | 'invalid_book_texture'
  | 'invalid_tar'
  | 'invalid_tar_entry'
  | 'target_not_empty'
  | 'invalid_target'
  | 'database_error'
  | 'integrity_check_failed'

const MAX_REPORTED_ISSUES = 30

export class RepoArchiveError extends Error {
  readonly code: RepoArchiveErrorCode
  readonly issues: readonly string[]

  constructor(code: RepoArchiveErrorCode, message: string, issues: readonly string[] = []) {
    const shown = issues.slice(0, MAX_REPORTED_ISSUES)
    const hidden = issues.length - shown.length
    const detail = shown.length === 0
      ? ''
      : `\n${shown.map(issue => `  - ${issue}`).join('\n')}${hidden > 0 ? `\n  - ……另有 ${hidden} 项` : ''}`
    super(`${message}${detail}`)
    this.name = 'RepoArchiveError'
    this.code = code
    this.issues = issues
  }
}

export function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
