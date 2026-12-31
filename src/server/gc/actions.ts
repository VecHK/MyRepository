import { z } from 'zod'
import type { V3Repository } from '../repo/repository'
import type { CleanupDays, GcFilter, GcSelection } from '../../shared/blob-gc'
import { listCandidates, history, references } from './inventory'
import { setGcPolicy } from './policy'

const page = z.number().int().nonnegative().max(100_000_000)
const time = z.number().int().nonnegative()
const filter = z.strictObject({
  tab: z.enum(['unused', 'issues']),
  purpose: z.string().optional(),
  registered: z.boolean().optional(),
  min_days: z.number().int().nonnegative().max(36500).optional(),
  order: z.enum(['largest', 'smallest', 'oldest', 'newest']),
})

export function gcActions(repo: V3Repository) {
  function start(task: 'scan' | 'clean' | 'rebuild' | 'verify', selection?: GcSelection) {
    void repo.gc.run(task, selection).catch(error => console.error('Blob 管理任务失败', error))
    return { started: true }
  }
  return {
    getBlobGcStatus: () => repo.gc.status(),
    scanBlobGc: () => start('scan'),
    verifyBlobPacks: () => start('verify'),
    rebuildBlobReferences: () => start('rebuild'),
    setBlobGcPolicy(input: { auto_cleanup_days: CleanupDays }) {
      const { auto_cleanup_days } = z.strictObject({
        auto_cleanup_days: z.union([z.literal(7), z.literal(30), z.literal(365), z.null()]),
      }).parse(input)
      return setGcPolicy(repo.db, auto_cleanup_days)
    },
    listBlobGcCandidates(payload: { filter: GcFilter; page: number; as_of: number }) {
      const input = z.strictObject({ filter, page, as_of: time }).parse(payload)
      return listCandidates(repo.db, input.filter, input.page, input.as_of)
    },
    cleanBlobGcCandidates(payload: GcSelection) {
      const input = z.strictObject({ scan: z.string().min(1), filter, as_of: time,
        all: z.boolean(), keys: z.array(z.string().regex(/^[0-9a-f]{32}$/)),
      }).parse(payload)
      if (input.filter.tab !== 'unused' || (!input.all && !input.keys.length)) throw new Error('请选择无引用文件')
      return start('clean', input)
    },
    getBlobReferences(payload: { blob_id: string; page: number }) {
      const input = z.strictObject({ blob_id: z.string(), page }).parse(payload)
      return references(repo, input.blob_id, input.page)
    },
    listBlobGcHistory(payload: { page: number }) {
      return {
        rows: history(repo.db, z.strictObject({ page }).parse(payload).page),
        total: Number(repo.db.prepare('SELECT count(*) AS n FROM blob_gc_history').get()?.n),
      }
    },
  }
}
