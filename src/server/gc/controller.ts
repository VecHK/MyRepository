import { setImmediate as yieldTurn } from 'node:timers/promises'
import { cleanupAt, type GcSelection } from '../../shared/blob-gc'
import { with_v3_transaction } from '../db'
import type { V3Repository } from '../repo/repository'
import { cleanFiles, recoverCleanup } from './cleanup'
import { counts, history, scanFiles, state } from './inventory'
import { gcPolicy } from './policy'
import { flushBlobReferences } from './references'
import { GC_TRIGGERS } from './schema'
import { refresh_blob_gc_stats } from './stats'
import { PACK_GC_TRIGGERS } from '../pack/schema'
import { pack_check_view, verify_blob_storage } from '../pack/verify'

type Task = 'scan' | 'rebuild' | 'clean' | 'verify'

export class BlobGc {
  private task: Task | null = null
  private progress = 0
  private running?: Promise<void>
  private controller = new AbortController()

  constructor(private repo: V3Repository) {}

  status() {
    const db = this.repo.db
    const { scan, scanned_at, error, ready, roots } = state(db)
    const { policy, id } = gcPolicy(db)
    return {
      scan, scanned_at, error, ready: !!ready, policy, configurable: id !== null,
      task: this.task, progress: this.progress, ...counts(db), latest: history(db, 0)[0] ?? null,
      pack_check: pack_check_view(this.repo),
      purposes: (JSON.parse(roots) as { purpose: string }[]).map(entry => entry.purpose),
    }
  }

  /** Startup recovery only; scans and retries are never scheduled automatically. */
  async start() {
    if (this.repo.blob_health.is_blocked()) return
    try { await recoverCleanup(this.repo) } catch (error) { this.recordError(error) }
    try {
      with_v3_transaction(this.repo.db, () => refresh_blob_gc_stats(this.repo.db))
    } catch (error) { this.recordError(error) }
  }

  async stop() {
    this.controller.abort()
    await this.running?.catch(() => undefined)
  }

  private recordError(error: unknown) {
    this.repo.db.prepare('UPDATE blob_gc_state SET error=?').run(error instanceof Error ? error.message : String(error))
  }

  private update = (count: number) => { this.progress = count }

  run(task: Task, selection?: GcSelection) {
    this.repo.blob_health.assert_available()
    if (this.running || this.repo.is_locked()) throw new Error('仓库正在执行其他任务')
    if (task === 'clean' && (!selection || selection.scan !== state(this.repo.db).scan)) {
      throw new Error('扫描结果已变更，请刷新列表')
    }
    this.task = task
    this.progress = 0
    this.running = this.execute(task, selection).catch(error => {
      // Deep verification keeps its own error/report. A read-only check must
      // not invalidate the last successful GC inventory.
      if (task !== 'verify') this.recordError(error)
      throw error
    }).finally(() => {
      this.running = undefined
      this.task = null
    })
    return this.running
  }

  private async rebuild(signal: AbortSignal) {
    const db = this.repo.db
    db.exec(`UPDATE blob_gc_state SET ready=0;
      DELETE FROM blob_references WHERE source='document' AND NOT EXISTS
        (SELECT 1 FROM item_texts WHERE item_id=blob_references.item_id)`)
    const page = db.prepare('SELECT id FROM items WHERE id>? ORDER BY id LIMIT 256')
    const mark = db.prepare(`INSERT OR REPLACE INTO blob_dirty(item_id,attributes,document)
      SELECT id,1,1 FROM items WHERE id>? AND id<=?`)
    let cursor = -1
    while (true) {
      signal.throwIfAborted()
      const rows = page.all(cursor)
      if (!rows.length) break
      const end = Number(rows[rows.length - 1].id)
      with_v3_transaction(db, () => mark.run(cursor, end))
      cursor = end
      this.progress += rows.length
      await yieldTurn()
    }
    db.exec('UPDATE blob_gc_state SET ready=1')
  }

  private async execute(task: Task, selection?: GcSelection) {
    const { db } = this.repo
    this.repo.blob_health.assert_available()
    const signal = AbortSignal.any([this.controller.signal, this.repo.blob_health.signal])
    if (task === 'verify') {
      await verify_blob_storage(this.repo, signal, this.update)
      return
    }
    await recoverCleanup(this.repo)
    const triggers = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all().map(row => row.name))
    if ([...GC_TRIGGERS, ...PACK_GC_TRIGGERS].some(name => !triggers.has(name))) {
      db.exec('UPDATE blob_gc_state SET ready=0')
      throw new Error('Blob 引用触发器缺失，已暂停清理，请检查数据库结构')
    }
    with_v3_transaction(db, () => flushBlobReferences(db))
    if (task === 'clean' && selection) return cleanFiles(this.repo, selection, false, signal, this.update)
    if (task === 'rebuild' || !state(db).ready) await this.rebuild(signal)
    this.task = 'scan'
    this.progress = 0
    await scanFiles(this.repo, signal, this.update)
    const { policy } = gcPolicy(db)
    const earliest = cleanupAt(0, policy)
    if (earliest === null || earliest > Date.now()) return
    this.task = 'clean'
    this.progress = 0
    await cleanFiles(this.repo, {
      scan: state(db).scan, all: true, keys: [], as_of: Date.now(),
      filter: { tab: 'unused', order: 'oldest', min_days: policy.auto_cleanup_days ?? 0 },
    }, true, signal, this.update)
  }
}
