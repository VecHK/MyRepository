import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import type { V3Database } from './db'
import type {
  BlobIntegrityIncident,
  BlobIntegrityIncidentKind,
  BlobStorageFault,
  BlobStorageFaultKind,
  BlobStorageFaultOperation,
  BlobStorageStatus,
  BlobStorageBlockedResponse,
} from '../shared/blob-health'

const FAULT_KINDS: ReadonlySet<string> = new Set<BlobStorageFaultKind>([
  'pack-missing', 'pack-unreadable', 'pack-size', 'pack-header', 'record-header',
  'payload-hash', 'pack-layout', 'pack-io', 'block-marker',
])
const FAULT_OPERATIONS: ReadonlySet<string> = new Set<BlobStorageFaultOperation>([
  'read', 'write', 'scan', 'verify', 'clean', 'import', 'startup',
])
const BLOCK_MARKER_FILE = '.myrepository-blob-block.json'
const RECENT_INCIDENT_LIMIT = 20

export type BlobFaultInput = {
  kind: Exclude<BlobStorageFaultKind, 'block-marker'>
  message: string
  operation: BlobStorageFaultOperation
  pack_id?: string | null
  blob_id?: string | null
  purpose?: string | null
  path?: string | null
  cause?: string | null
}

export type BlobIncidentInput = {
  kind: BlobIntegrityIncidentKind
  source: BlobStorageFaultOperation
  pack_id?: string | null
  blob_id?: string | null
  purpose?: string | null
  path?: string | null
  message: string
  detail?: string | null
}

type KnownBadPack = {
  incident_id: number | null
  kind: BlobIntegrityIncidentKind
  message: string
  blob_id: string | null
  purpose: string | null
  path: string | null
}

export class BlobStorageBlockedError extends Error {
  readonly status = 503
  readonly code = 'blob_storage_blocked'

  constructor(readonly fault: BlobStorageFault) {
    super(fault.message)
    this.name = 'BlobStorageBlockedError'
  }
}

export function blob_blocked_response_body(fault: BlobStorageFault): BlobStorageBlockedResponse {
  return {
    code: 'blob_storage_blocked',
    message: fault.message,
    fault,
  }
}

function is_fault(value: unknown): value is BlobStorageFault {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const fault = value as Record<string, unknown>
  return typeof fault.kind === 'string'
    && FAULT_KINDS.has(fault.kind)
    && typeof fault.operation === 'string'
    && FAULT_OPERATIONS.has(fault.operation)
    && typeof fault.message === 'string'
    && typeof fault.detected_at === 'number'
    && Number.isFinite(fault.detected_at)
}

function nullable_string(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function nullable_id(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

function normalize_fault(value: BlobStorageFault): BlobStorageFault {
  return {
    kind: value.kind,
    message: value.message,
    detected_at: value.detected_at,
    operation: value.operation,
    pack_id: nullable_string(value.pack_id),
    blob_id: nullable_string(value.blob_id),
    purpose: nullable_string(value.purpose),
    path: nullable_string(value.path),
    cause: nullable_string(value.cause),
    incident_id: nullable_id(value.incident_id),
  }
}

/**
 * Process-wide Blob storage health latch. A detected Pack fault cannot be
 * rolled back with a SQLite transaction, so its persistent marker is a
 * separate atomically-written sidecar file under the storage root.
 */
export class BlobHealth {
  readonly marker_path: string
  private blocked_fault: BlobStorageFault | null = null
  private abort_controller = new AbortController()
  private readonly known_bad_packs = new Map<string, KnownBadPack>()
  private readonly bad_loose_paths = new Map<string, Set<string>>()
  private readonly fault_listeners = new Set<(fault: BlobStorageFault) => void>()
  private readonly skip_listeners = new Set<() => void>()
  private persistence_error: string | null = null

  constructor(
    private readonly db: V3Database,
    storage_path: string,
  ) {
    this.marker_path = path.join(storage_path, BLOCK_MARKER_FILE)
    this.load_known_bad_packs()
    if (this.incidents_available()) {
      const rows = this.db.prepare(`SELECT blob_id, path FROM blob_integrity_incidents
        WHERE resolved_at IS NULL AND kind='loose-hash' AND blob_id IS NOT NULL AND path IS NOT NULL`)
        .all() as Array<{ blob_id: string; path: string }>
      for (const row of rows) this.mark_loose_damage(row.blob_id, row.path)
    }
    this.load_marker()
  }

  get signal(): AbortSignal {
    return this.abort_controller.signal
  }

  is_blocked(): boolean {
    return this.blocked_fault !== null
  }

  current_fault(): BlobStorageFault | null {
    return this.blocked_fault
  }

  on_fault(listener: (fault: BlobStorageFault) => void): () => void {
    this.fault_listeners.add(listener)
    return () => this.fault_listeners.delete(listener)
  }

  on_skip(listener: () => void): () => void {
    this.skip_listeners.add(listener)
    return () => this.skip_listeners.delete(listener)
  }

  private notify_fault(fault: BlobStorageFault): void {
    for (const listener of this.fault_listeners) {
      try {
        listener(fault)
      } catch (error) {
        console.error('Blob 存储故障监听器失败', error)
      }
    }
  }

  private notify_skip(): void {
    for (const listener of this.skip_listeners) {
      try {
        listener()
      } catch (error) {
        console.error('Blob 存储跳过监听器失败', error)
      }
    }
  }

  private incidents_available(): boolean {
    return this.db.prepare(
      `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'blob_integrity_incidents'`,
    ).get() !== undefined
  }

  private load_known_bad_packs(): void {
    if (!this.incidents_available()) return
    const rows = this.db.prepare(`SELECT id, kind, pack_id, blob_id, purpose, path, message
      FROM blob_integrity_incidents
      WHERE resolved_at IS NULL AND pack_id IS NOT NULL
      ORDER BY id DESC`).all() as Array<{
      id: number
      kind: BlobIntegrityIncidentKind
      pack_id: string
      blob_id: string | null
      purpose: string | null
      path: string | null
      message: string
    }>
    for (const row of rows) {
      if (this.known_bad_packs.has(row.pack_id)) continue
      this.known_bad_packs.set(row.pack_id, {
        incident_id: Number(row.id),
        kind: row.kind,
        message: row.message,
        blob_id: row.blob_id,
        purpose: row.purpose,
        path: row.path,
      })
    }
  }

  private load_marker(): void {
    let text: string
    try {
      if (!fs.existsSync(this.marker_path)) return
      text = fs.readFileSync(this.marker_path, 'utf8')
    } catch (error) {
      this.blocked_fault = this.marker_fault(`无法读取 Blob 封锁标记 ${this.marker_path}: ${String(error)}`)
      this.abort_controller.abort(new BlobStorageBlockedError(this.blocked_fault))
      return
    }
    try {
      const parsed = JSON.parse(text) as { version?: unknown; fault?: unknown }
      if (parsed.version !== 1 || !is_fault(parsed.fault)) {
        throw new Error('封锁标记格式或版本无效')
      }
      this.blocked_fault = normalize_fault(parsed.fault)
      this.abort_controller.abort(new BlobStorageBlockedError(this.blocked_fault))
    } catch (error) {
      this.blocked_fault = this.marker_fault(
        `Blob 封锁标记损坏，已按故障状态处理 ${this.marker_path}: ${error instanceof Error ? error.message : String(error)}`,
      )
      this.abort_controller.abort(new BlobStorageBlockedError(this.blocked_fault))
    }
  }

  private marker_fault(message: string): BlobStorageFault {
    return {
      kind: 'block-marker',
      message,
      detected_at: Date.now(),
      operation: 'startup',
      pack_id: null,
      blob_id: null,
      purpose: null,
      path: this.marker_path,
      cause: null,
      incident_id: null,
    }
  }

  private write_marker(fault: BlobStorageFault): void {
    const temp_path = `${this.marker_path}.${process.pid}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temp_path, JSON.stringify({ version: 1, fault }), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      })
      const fd = fs.openSync(temp_path, 'r+')
      try {
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(temp_path, this.marker_path)
      try {
        const directory_fd = fs.openSync(path.dirname(this.marker_path), 'r')
        try {
          fs.fsyncSync(directory_fd)
        } finally {
          fs.closeSync(directory_fd)
        }
      } catch {
        // Directory fsync is not available on every supported filesystem.
      }
      this.persistence_error = null
    } catch (error) {
      try { fs.rmSync(temp_path, { force: true }) } catch { /* best effort */ }
      this.persistence_error = `无法写入 Blob 封锁标记 ${this.marker_path}: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  private activate_fault(fault: BlobStorageFault): BlobStorageBlockedError {
    this.blocked_fault = fault
    this.write_marker(fault)
    const error = new BlobStorageBlockedError(fault)
    this.abort_controller.abort(error)
    this.notify_fault(fault)
    return error
  }

  /**
   * Latch a newly-detected Pack fault. Incident rows are content-corruption
   * records; structural faults pass no incident and only enter the marker/log.
   */
  block(input: BlobFaultInput, incident?: BlobIncidentInput): BlobStorageBlockedError {
    if (this.blocked_fault !== null) return new BlobStorageBlockedError(this.blocked_fault)
    let incident_id: number | null = null
    if (incident !== undefined) {
      incident_id = this.record_incident(incident)?.id ?? null
    }
    const now = Date.now()
    const fault: BlobStorageFault = {
      kind: input.kind,
      message: input.message,
      detected_at: now,
      operation: input.operation,
      pack_id: input.pack_id ?? null,
      blob_id: input.blob_id ?? null,
      purpose: input.purpose ?? null,
      path: input.path ?? null,
      cause: input.cause ?? null,
      incident_id,
    }
    return this.activate_fault(fault)
  }

  fail(input: BlobFaultInput, incident?: BlobIncidentInput): never {
    throw this.block(input, incident)
  }

  assert_available(): void {
    if (this.blocked_fault !== null) throw new BlobStorageBlockedError(this.blocked_fault)
  }

  /**
   * After an explicit "skip", previously-observed silently corrupt Packs keep
   * their quarantine: touching one blocks again immediately. Deep verification
   * opts out so a repaired Pack can be checked and cleared.
   */
  assert_pack_not_known_bad(
    pack_id: string,
    operation: BlobStorageFaultOperation,
    options: { bypass?: boolean } = {},
  ): void {
    this.assert_available()
    if (options.bypass === true) return
    const known = this.known_bad_packs.get(pack_id)
    if (known === undefined) return
    const fault: BlobStorageFault = {
      kind: known.kind === 'payload-hash'
        ? 'payload-hash'
        : known.kind === 'record-header' ? 'record-header' : 'pack-header',
      message: `已知静默损坏 Pack(${pack_id}): ${known.message}`,
      detected_at: Date.now(),
      operation,
      pack_id,
      blob_id: known.blob_id,
      purpose: known.purpose,
      path: known.path,
      cause: '该 Pack 的未解决内容损坏记录仍存在；修复后需成功完成一次深度校验',
      incident_id: known.incident_id,
    }
    throw this.activate_fault(fault)
  }

  known_bad_loose_paths(blob_id: string): ReadonlySet<string> | undefined {
    return this.bad_loose_paths.get(blob_id)
  }

  private mark_loose_damage(blob_id: string, file_path: string): void {
    const paths = this.bad_loose_paths.get(blob_id) ?? new Set<string>()
    paths.add(path.resolve(file_path))
    this.bad_loose_paths.set(blob_id, paths)
  }

  record_incident(input: BlobIncidentInput): BlobIntegrityIncident | null {
    if (input.kind === 'loose-hash' && input.blob_id && input.path) {
      if (this.bad_loose_paths.get(input.blob_id)?.has(path.resolve(input.path))) return null
      this.mark_loose_damage(input.blob_id, input.path)
    }
    let recorded: BlobIntegrityIncident | null = null
    if (this.incidents_available()) {
      try {
        const detected_at = Date.now()
        const detail = input.detail ?? null
        const result = this.db.prepare(`INSERT INTO blob_integrity_incidents(
            detected_at, resolved_at, kind, source, pack_id, blob_id, purpose, path, message, detail
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          detected_at,
          input.kind,
          input.source,
          input.pack_id ?? null,
          input.blob_id ?? null,
          input.purpose ?? null,
          input.path ?? null,
          input.message,
          detail,
        )
        recorded = {
          id: Number(result.lastInsertRowid),
          detected_at,
          resolved_at: null,
          kind: input.kind,
          source: input.source,
          pack_id: input.pack_id ?? null,
          blob_id: input.blob_id ?? null,
          purpose: input.purpose ?? null,
          path: input.path ?? null,
          message: input.message,
          detail,
        }
      } catch (error) {
        this.persistence_error = `无法记录 Blob 静默损坏事件: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    if (input.pack_id !== undefined && input.pack_id !== null) {
      this.known_bad_packs.set(input.pack_id, {
        incident_id: recorded?.id ?? null,
        kind: input.kind,
        message: input.message,
        blob_id: input.blob_id ?? null,
        purpose: input.purpose ?? null,
        path: input.path ?? null,
      })
    }
    return recorded
  }

  resolve_pack_incidents(pack_id: string): void {
    if (this.incidents_available()) {
      try {
        this.db.prepare(`UPDATE blob_integrity_incidents SET resolved_at=?
          WHERE pack_id=? AND resolved_at IS NULL`).run(Date.now(), pack_id)
      } catch (error) {
        this.persistence_error = `无法更新 Blob 静默损坏记录: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    this.known_bad_packs.delete(pack_id)
  }

  resolve_loose_incidents(blob_id: string, file_path: string): void {
    if (this.incidents_available()) {
      try {
        this.db.prepare(`UPDATE blob_integrity_incidents SET resolved_at=?
          WHERE kind='loose-hash' AND blob_id=? AND path=? AND resolved_at IS NULL`)
          .run(Date.now(), blob_id, file_path)
      } catch (error) {
        this.persistence_error = `无法更新 Blob 静默损坏记录: ${error instanceof Error ? error.message : String(error)}`
        return
      }
    }
    const paths = this.bad_loose_paths.get(blob_id)
    paths?.delete(path.resolve(file_path))
    if (paths?.size === 0) this.bad_loose_paths.delete(blob_id)
  }

  skip_blocked(): boolean {
    if (this.blocked_fault === null) return false
    try {
      fs.rmSync(this.marker_path, { force: true })
    } catch (error) {
      this.persistence_error = `无法清除 Blob 封锁标记 ${this.marker_path}: ${error instanceof Error ? error.message : String(error)}`
      throw new Error(this.persistence_error)
    }
    this.blocked_fault = null
    this.persistence_error = null
    this.abort_controller = new AbortController()
    this.notify_skip()
    return true
  }

  status(): BlobStorageStatus {
    let recent: BlobIntegrityIncident[] = []
    if (this.incidents_available()) {
      try {
        const rows = this.db.prepare(`SELECT id, detected_at, resolved_at, kind, source,
            pack_id, blob_id, purpose, path, message, detail
          FROM blob_integrity_incidents ORDER BY id DESC LIMIT ?`).all(RECENT_INCIDENT_LIMIT) as Array<{
          id: number
          detected_at: number
          resolved_at: number | null
          kind: BlobIntegrityIncidentKind
          source: BlobStorageFaultOperation
          pack_id: string | null
          blob_id: string | null
          purpose: string | null
          path: string | null
          message: string
          detail: string | null
        }>
        recent = rows.map(row => ({
          id: Number(row.id),
          detected_at: Number(row.detected_at),
          resolved_at: row.resolved_at === null ? null : Number(row.resolved_at),
          kind: row.kind,
          source: row.source,
          pack_id: row.pack_id,
          blob_id: row.blob_id,
          purpose: row.purpose,
          path: row.path,
          message: row.message,
          detail: row.detail,
        }))
      } catch (error) {
        this.persistence_error = `无法读取 Blob 静默损坏记录: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    return {
      blocked: this.blocked_fault !== null,
      fault: this.blocked_fault,
      active_pack_incidents: this.known_bad_packs.size,
      recent_integrity_incidents: recent,
      persistence_error: this.persistence_error,
    }
  }
}
