import type { MigrationProgress } from './migration'

function progress_between(
  done: number,
  total: number,
  start: number,
  end: number,
): number {
  const ratio = total <= 0 ? 1 : Math.min(1, Math.max(0, done / total))
  return Math.round(start + (end - start) * ratio)
}

/**
 * Map the migration's phase-local counts onto one monotonically increasing
 * 0–100 percentage. Tag loading and target tag preparation occupy separate
 * ranges so the second loop cannot make the bar jump backwards.
 */
export function migration_progress_percent(
  progress: MigrationProgress | null,
): number {
  if (progress === null) return 0
  if (progress.phase === 'verify') return 2
  if (progress.phase === 'tags') {
    return progress.stage === 'source'
      ? progress_between(progress.done, progress.total, 2, 6)
      : progress_between(progress.done, progress.total, 6, 12)
  }
  if (progress.phase === 'items') {
    return progress_between(progress.done, progress.total, 12, 82)
  }
  if (progress.phase === 'source_marking') {
    return progress_between(progress.done, progress.total, 82, 94)
  }
  return progress_between(progress.done, progress.total, 94, 100)
}
