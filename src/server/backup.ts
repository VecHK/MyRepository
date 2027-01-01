import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { V3Repository } from './repo/repository'
import type { V3ServerConfig } from './config'
import { publishBackup } from './backup-snapshot'

export { createBackup, verifyBackup, restoreBackup } from './backup-snapshot'

type Gate = {
  active: number
  drained?: () => void
  backup?: ReturnType<typeof publishBackup>
}
const gates = new WeakMap<DatabaseSync, Gate>()

function gateFor(db: DatabaseSync) {
  let gate = gates.get(db)
  if (!gate) {
    gate = { active: 0 }
    gates.set(db, gate)
  }
  return gate
}

export function isBackupRunning(repo: V3Repository): boolean {
  return thumbnailWritesPaused(repo.db)
}

export function thumbnailWritesPaused(db: DatabaseSync): boolean {
  return !!gates.get(db)?.backup
}

function enter(gate: Gate) {
  gate.active++
  return () => {
    if (--gate.active === 0) {
      gate.drained?.()
      gate.drained = undefined
    }
  }
}

// A rejected Promise.all may finish an HTTP request while sibling thumbnail
// conversions are still running. Count the actual work, not just the response.
export async function trackThumbnail<T>(db: DatabaseSync, run: () => Promise<T>): Promise<T> {
  const release = enter(gateFor(db))
  try { return await run() } finally { release() }
}

// Fail closed for new actions. In particular getDocumentTree can create a
// root, getBlobReferences flushes dirty rows, and getStatus can clear a latch.
const readOnly = new Set([
  'getServerStatus', 'getPreferences', 'getItemText', 'getBlobGcStatus', 'listBlobGcHistory',
  'getTag', 'getTagByName', 'getQuickTags', 'tagnameHasDuplicate', 'searchTag', 'searchTagPage',
  'getBulkPreviewItems', 'listingItemAdvancedIds', 'getItem', 'getItems',
  'getItemByAlias', 'getItemByGlobalId', 'filterList', 'listingItemAdvanced',
  'listBlobGcCandidates', 'checkRepositoryIntegrity',
])

export function admitRequest(repo: V3Repository, action: string, payload?: unknown) {
  const gate = gateFor(repo.db)
  if (!gate.backup) return enter(gate)
  if (readOnly.has(action) || (action === 'getStatus' && !(payload as { skip_blocked?: boolean })?.skip_blocked)) {
    return () => {}
  }
  return null
}

function assertIdle(repo: V3Repository) {
  repo.blob_health.assert_available()
  if (repo.is_locked() || repo.gc.busy) {
    throw Object.assign(new Error('仓库正在执行其他维护任务'), { status: 409 })
  }
}

export function onlineBackup(repo: V3Repository, config: V3ServerConfig) {
  const gate = gateFor(repo.db)
  if (gate.backup) throw Object.assign(new Error('备份已在运行'), { status: 409 })
  assertIdle(repo)
  // Close admission synchronously, before waiting for already-admitted uploads.
  gate.backup = Promise.resolve().then(async () => {
    if (gate.active) await new Promise<void>(resolve => { gate.drained = resolve })
    assertIdle(repo)
    const changes = () => repo.db.prepare('SELECT total_changes() AS n').get()?.n
    const initial = changes()
    return publishBackup(config, `${path.resolve(config.storage_path)}.backup`, () => {
      assertIdle(repo)
      if (changes() !== initial) throw new Error('备份期间数据库发生变化，请重试')
    })
  }).finally(() => { gate.backup = undefined })
  return gate.backup
}

export async function waitForBackup(repo: V3Repository) {
  await gates.get(repo.db)?.backup?.catch(() => undefined)
}

/** Dedicated local CLI route. No paths, overwrite flag, or credentials in the request. */
export function localBackupRequest(request?: IncomingMessage): boolean {
  const peer = request?.socket.remoteAddress
  return !!request && (peer === '127.0.0.1' || peer === '::ffff:127.0.0.1' || peer === '::1')
    && request.headers.host === `127.0.0.1:${request.socket.localPort}`
    && request.headers.origin === undefined && request.headers.forwarded === undefined
    && request.headers['x-forwarded-for'] === undefined
    && request.headers['x-myrepository-backup'] === 'create'
    && !request.headers['transfer-encoding'] && Number(request.headers['content-length'] ?? 0) === 0
}
