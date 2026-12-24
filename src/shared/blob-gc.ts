export const GC_DAY = 86_400_000
export const GC_PERIODS = [7, 30, 365] as const
export type CleanupDays = typeof GC_PERIODS[number] | null
export type BlobGcOptions = { auto_cleanup_days: CleanupDays; policy_changed_at: number | null }
export const DEFAULT_BLOB_GC: BlobGcOptions = { auto_cleanup_days: null, policy_changed_at: null }

export function parseBlobGcOptions(value: unknown): BlobGcOptions {
  if (!value || typeof value !== 'object') return { ...DEFAULT_BLOB_GC }
  const { auto_cleanup_days: days, policy_changed_at: since } = value as Partial<BlobGcOptions>
  if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0
    || (days !== null && !GC_PERIODS.some(period => period === days))) return { ...DEFAULT_BLOB_GC }
  return { auto_cleanup_days: days ?? null, policy_changed_at: since }
}

export function cleanupAt(since: number, policy: BlobGcOptions): number | null {
  if (policy.auto_cleanup_days === null || policy.policy_changed_at === null) return null
  return Math.max(since, policy.policy_changed_at) + policy.auto_cleanup_days * GC_DAY
}

export type GcFilter = {
  tab: 'unused' | 'issues'
  purpose?: string
  registered?: boolean
  min_days?: number
  order: 'largest' | 'smallest' | 'oldest' | 'newest'
}

export type GcSelection = { scan: string; filter: GcFilter; as_of: number; all: boolean; keys: string[] }
export type GcHistory = {
  id: number; started_at: number; mode: 'auto' | 'manual'; removed: number
  skipped: number; failed: number; bytes: number; finished_at: number | null
}
