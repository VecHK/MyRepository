import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import crypto, { randomUUID } from 'node:crypto'

import type { BlobMeta } from '../../shared/item'
import type { BlobStorageFaultOperation } from '../../shared/blob-health'
import {
  PACK_FILE_BYTES,
  PACK_HEADER_BYTES,
  PACK_RECORD_HEADER_BYTES,
} from '../../shared/blob-pack'
import { is_blob_id } from '../blobs'
import type { BlobStore } from '../blob-store'
import type { BlobHealth } from '../blob-health'
import { with_v3_transaction, type V3Database } from '../db'
import { renewBlob } from '../gc/references'
import type { BlobPackConfig } from './config'
import {
  decode_pack_header,
  decode_record_header,
  encode_pack_header,
  encode_record_header,
  record_length,
} from './format'
import { pack_layout_issue, pack_segment_issue } from './layout'
import { KeyedMutex } from './lock'
import { recoverPackDeletions } from './reclaim'
import { planPackMove } from './move-plan'
import { getPackThresholdBytes } from './preferences'

export type PackWriteSource =
  | { kind: 'bytes'; bytes: Uint8Array }
  | { kind: 'file'; path: string; expected_size: number }

export type PackWriteInput = {
  id: string
  payload_size: number
  metadata: Pick<BlobMeta, 'mime' | 'width' | 'height'>
  purpose: string
  source: PackWriteSource
  create_date?: number
}

export type PackEntryLocation = {
  id: number
  pack_id: string
  purpose: string
  blob_id: string
  record_offset: number
  record_length: number
  payload_offset: number
  payload_length: number
}

type PackRow = {
  id: string
  purpose: string
  format_version: number
  size: number
  create_date: number
}

type SegmentRow = {
  id: number
  pack_id: string
  offset: number
  length: number
}

type Lease = { count: number; pack_id: string }

const DATA_AREA_BYTES = PACK_FILE_BYTES - PACK_HEADER_BYTES

export type PackSegment = SegmentRow

function assert_pack_path_safe(pack_id: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(pack_id)) {
    throw new Error(`非法 Pack ID: ${pack_id}`)
  }
}

function to_buffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export async function write_all_at(
  handle: fsp.FileHandle,
  data: Uint8Array,
  position: number,
): Promise<void> {
  const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  let written = 0
  while (written < buffer.byteLength) {
    const result = await handle.write(buffer, written, buffer.byteLength - written, position + written)
    if (result.bytesWritten <= 0) throw new Error('Pack 写入未取得进展')
    written += result.bytesWritten
  }
}

function ensure_blob_row(
  db: V3Database,
  id: string,
  payload_size: number,
  metadata: Pick<BlobMeta, 'mime' | 'width' | 'height'>,
  create_date: number = Date.now(),
): BlobMeta {
  if (metadata.mime.startsWith('image/') && metadata.width !== null && metadata.height !== null) {
    db.prepare(`UPDATE blobs SET mime = ?, width = ?, height = ?
      WHERE id = ? AND width IS NULL AND height IS NULL`)
      .run(metadata.mime, metadata.width, metadata.height, id)
  }
  db.prepare(`INSERT OR IGNORE INTO blobs(id, size, mime, width, height, create_date)
    VALUES (?, ?, ?, ?, ?, ?)`).run(id, payload_size, metadata.mime, metadata.width, metadata.height, create_date)
  const current = db.prepare('SELECT id, size, mime, width, height FROM blobs WHERE id = ?').get(id) as BlobMeta
  renewBlob(db, id)
  return current
}

async function sync_directory(directory: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await fsp.open(directory, fs.constants.O_RDONLY)
  try { await handle.sync() } finally { await handle.close() }
}

/**
 * Best-effort physical reservation without writing 512MiB of payload. Linux's
 * fallocate reserves extents; other platforms and filesystems simply fall back
 * to the logical file size set below, which keeps the format functional.
 */
async function reserve_pack_extent(file_path: string): Promise<void> {
  if (process.platform !== 'linux') return
  await new Promise<void>(resolve => {
    execFile(
      'fallocate',
      ['-l', String(PACK_FILE_BYTES), file_path],
      { timeout: 60_000 },
      () => resolve(),
    )
  })
}

export class PackStore {
  private readonly locks = new KeyedMutex()
  private readonly creation_locks = new KeyedMutex()
  private readonly leases = new Map<number, Lease>()
  private readonly enabled: ReadonlySet<string>
  private readonly creating = new Set<string>()
  private readonly validated_layouts = new Set<string>()

  constructor(
    private readonly db: V3Database,
    private readonly blob_store: BlobStore,
    config: BlobPackConfig,
    private readonly health: BlobHealth,
  ) {
    this.enabled = new Set(config.purposes)
    this.health.on_skip(() => this.validated_layouts.clear())
  }

  /** A process restart leaves no valid readers, so quarantine can be released. */
  recover(): void {
    recoverPackDeletions(this.db, this.blob_store)
    const available = this.db.prepare(
      'SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?',
    ).get('table', 'blob_pack_retired_segments')
    if (available === undefined) return
    const next = this.db.prepare(`SELECT location_id, pack_id, offset, length
      FROM blob_pack_retired_segments ORDER BY pack_id, offset LIMIT 1`)
    if (next.get() === undefined) return
    with_v3_transaction(this.db, () => {
      // Validate every affected Pack before releasing any quarantine. Keep the
      // repository accessible for diagnosis if a damaged layout blocks startup.
      for (const row of this.db.prepare('SELECT DISTINCT pack_id FROM blob_pack_retired_segments').iterate()) {
        const pack_id = String(row.pack_id)
        const issue = pack_layout_issue(this.db, pack_id)
        if (issue !== null) {
          this.health.block({ kind: 'pack-layout', operation: 'startup', pack_id, message: `Pack 布局异常: ${issue}` })
          return
        }
      }
      const remove = this.db.prepare('DELETE FROM blob_pack_retired_segments WHERE location_id = ?')
      for (;;) {
        const segment = next.get() as { location_id: number; pack_id: string; offset: number; length: number } | undefined
        if (segment === undefined) break
        remove.run(segment.location_id)
        this.add_available(segment.pack_id, segment.offset, segment.length)
      }
    })
  }

  /** Resource paths are derived from the Pack purpose and its configured root. */
  pack_path(pack_id: string): string {
    assert_pack_path_safe(pack_id)
    const row = this.db.prepare('SELECT purpose FROM blob_packs WHERE id = ?').get(pack_id) as
      { purpose?: string } | undefined
    if (row?.purpose === undefined) throw new Error(`Pack 不存在: ${pack_id}`)
    return path.join(this.blob_store.write_root(row.purpose), '.packs', `${pack_id}.pack`)
  }

  pack_directory_for_purpose(purpose: string): string {
    return path.join(this.blob_store.write_root(purpose), '.packs')
  }

  packs() {
    return this.db.prepare('SELECT * FROM blob_packs ORDER BY create_date, id').all() as PackRow[]
  }

  entries_for_blob(blob_id: string): PackEntryLocation[] {
    return this.db.prepare(`
      SELECT e.id, e.pack_id, p.purpose, e.blob_id, e.record_offset, e.record_length,
        e.payload_offset, e.payload_length
      FROM blob_pack_entries e JOIN blob_packs p ON p.id = e.pack_id
      WHERE e.blob_id = ? ORDER BY e.id
    `).all(blob_id) as PackEntryLocation[]
  }

  /**
   * Reserve a live entry for a reader. The entry may be deleted immediately
   * afterwards: its bytes move to quarantine and stay readable through this id.
   */
  acquire_location(entry_id: number): PackEntryLocation | null {
    const location = this.db.prepare(`
      SELECT e.id, e.pack_id, p.purpose, e.blob_id, e.record_offset, e.record_length,
        e.payload_offset, e.payload_length
      FROM blob_pack_entries e JOIN blob_packs p ON p.id = e.pack_id
      WHERE e.id = ?
    `).get(entry_id) as PackEntryLocation | undefined
    if (location === undefined) return null
    const current = this.leases.get(entry_id)
    this.leases.set(entry_id, {
      count: (current?.count ?? 0) + 1,
      pack_id: location.pack_id,
    })
    return location
  }

  has_readers(location_id: number): boolean {
    return (this.leases.get(location_id)?.count ?? 0) > 0
  }

  has_pack_readers(pack_id: string): boolean {
    for (const lease of this.leases.values()) {
      if (lease.pack_id === pack_id) return true
    }
    return false
  }

  is_creating_pack(pack_id: string): boolean {
    return this.creating.has(pack_id)
  }

  /** Serialize a physical write or structural maintenance against one Pack. */
  async with_lock<T>(pack_id: string, fn: () => Promise<T> | T): Promise<T> {
    return this.locks.run(pack_id, async () => await fn())
  }

  private missing_error(error: unknown): boolean {
    return (error as NodeJS.ErrnoException | null | undefined)?.code === 'ENOENT'
  }

  private error_text(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }

  /**
   * Structural fail-stop check for a registered Pack.
   *
   * Reads verify the file, Pack header/CRC and, when an entry is supplied, the
   * target record header/CRC and its range. Maintenance always requests a full
   * layout check. Ordinary writes validate the whole Pack once per open, then
   * check the selected segment and its neighbors under the same Pack lock.
   */
  async assert_registered_pack_healthy(
    pack_id: string,
    options: {
      operation: BlobStorageFaultOperation
      blob_id?: string | null
      entry?: {
        blob_id: string
        record_offset: number
        record_length: number
        payload_length: number
      } | null
      require_layout?: boolean
      segment?: SegmentRow
      bypass_known_bad?: boolean
    },
  ): Promise<void> {
    const {
      operation,
      blob_id = null,
      entry = null,
      require_layout = false,
      segment,
      bypass_known_bad = false,
    } = options
    this.health.assert_pack_not_known_bad(pack_id, operation, { bypass: bypass_known_bad })

    const pack_row = this.db.prepare('SELECT purpose FROM blob_packs WHERE id = ?')
      .get(pack_id) as { purpose: string } | undefined
    if (pack_row === undefined) {
      throw this.health.block({
        kind: 'pack-missing',
        message: `Pack 登记不存在: ${pack_id}`,
        operation,
        pack_id,
        blob_id,
      })
    }
    let file_path: string
    try {
      file_path = this.pack_path(pack_id)
    } catch (error) {
      throw this.health.block({
        kind: 'pack-unreadable',
        message: `无法解析 Pack 路径: ${this.error_text(error)}`,
        operation,
        pack_id,
        blob_id,
        purpose: pack_row.purpose,
        cause: this.error_text(error),
      })
    }
    const base = { operation, pack_id, blob_id, purpose: pack_row.purpose, path: file_path }

    let info
    try {
      info = await fsp.stat(file_path)
    } catch (error) {
      throw this.health.block({
        ...base,
        kind: this.missing_error(error) ? 'pack-missing' : 'pack-unreadable',
        message: this.missing_error(error) ? 'Pack 文件缺失' : 'Pack 文件无法读取',
        cause: this.error_text(error),
      })
    }
    if (!info.isFile()) {
      throw this.health.block({ ...base, kind: 'pack-unreadable', message: 'Pack 路径不是普通文件' })
    }
    if (info.size !== PACK_FILE_BYTES) {
      throw this.health.block({
        ...base,
        kind: 'pack-size',
        message: `Pack 大小为 ${info.size} 字节，预期 ${PACK_FILE_BYTES}`,
      })
    }
    try {
      await fsp.access(file_path, fs.constants.R_OK)
    } catch (error) {
      throw this.health.block({
        ...base,
        kind: 'pack-unreadable',
        message: 'Pack 文件不可读',
        cause: this.error_text(error),
      })
    }

    let handle: fsp.FileHandle
    try {
      handle = await fsp.open(file_path, 'r')
    } catch (error) {
      throw this.health.block({
        ...base,
        kind: this.missing_error(error) ? 'pack-missing' : 'pack-unreadable',
        message: this.missing_error(error) ? 'Pack 文件缺失' : 'Pack 文件无法打开',
        cause: this.error_text(error),
      })
    }
    try {
      const header = Buffer.alloc(PACK_HEADER_BYTES)
      let header_read: number
      try {
        header_read = (await handle.read(header, 0, PACK_HEADER_BYTES, 0)).bytesRead
      } catch (error) {
        throw this.health.block({
          ...base,
          kind: 'pack-unreadable',
          message: '读取 Pack 头失败',
          cause: this.error_text(error),
        })
      }
      if (header_read !== PACK_HEADER_BYTES) {
        throw this.health.block({
          ...base,
          kind: 'pack-size',
          message: `Pack 头读取不完整: ${header_read}/${PACK_HEADER_BYTES} 字节`,
        })
      }
      const header_issues = decode_pack_header(header, pack_id).issues
      if (header_issues.length > 0) {
        const message = `Pack 头异常: ${header_issues.join('；')}`
        throw this.health.block(
          { ...base, kind: 'pack-header', message },
          {
            kind: 'pack-header',
            source: operation,
            pack_id,
            blob_id,
            purpose: pack_row.purpose,
            path: file_path,
            message,
            detail: JSON.stringify({ issues: header_issues }),
          },
        )
      }

      if (require_layout || segment !== undefined) {
        const full = require_layout || !this.validated_layouts.has(pack_id)
        let layout = full ? pack_layout_issue(this.db, pack_id) : null
        if (layout === null && segment !== undefined) {
          layout = pack_segment_issue(this.db, pack_id, segment)
        }
        if (layout !== null) {
          this.validated_layouts.delete(pack_id)
          throw this.health.block({
            ...base,
            kind: 'pack-layout',
            message: `Pack 布局异常: ${layout}`,
          })
        }
        if (segment !== undefined) this.validated_layouts.add(pack_id)
      }

      if (entry !== null) {
        const layout_valid = Number.isSafeInteger(entry.record_offset)
          && Number.isSafeInteger(entry.record_length)
          && Number.isSafeInteger(entry.payload_length)
          && entry.record_offset >= PACK_HEADER_BYTES
          && entry.record_length >= PACK_RECORD_HEADER_BYTES
          && entry.payload_length >= 0
          && entry.record_length === entry.payload_length + PACK_RECORD_HEADER_BYTES
          && entry.record_offset + entry.record_length <= PACK_FILE_BYTES
        if (!layout_valid) {
          throw this.health.block({
            ...base,
            kind: 'pack-layout',
            message: 'Pack 记录范围与文件布局不一致',
          })
        }
        const raw = Buffer.alloc(PACK_RECORD_HEADER_BYTES)
        let record_read: number
        try {
          record_read = (await handle.read(raw, 0, PACK_RECORD_HEADER_BYTES, entry.record_offset)).bytesRead
        } catch (error) {
          throw this.health.block({
            ...base,
            kind: 'pack-unreadable',
            message: '读取 Pack 记录头失败',
            cause: this.error_text(error),
          })
        }
        if (record_read !== PACK_RECORD_HEADER_BYTES) {
          throw this.health.block({
            ...base,
            kind: 'pack-size',
            message: `Pack 记录头读取不完整: ${record_read}/${PACK_RECORD_HEADER_BYTES} 字节`,
          })
        }
        const decoded = decode_record_header(raw)
        const record_issues = decoded.issues
        if (decoded.header !== null) {
          if (decoded.header.blob_id !== entry.blob_id) {
            record_issues.push('记录头 Blob ID 与数据库不一致')
          }
          if (decoded.header.payload_bytes !== entry.payload_length) {
            record_issues.push('记录头 payload 长度与数据库不一致')
          }
          if (decoded.header.record_bytes !== entry.record_length) {
            record_issues.push('记录头记录长度与数据库不一致')
          }
        }
        if (record_issues.length > 0) {
          const message = `Pack 记录头异常: ${record_issues.join('；')}`
          throw this.health.block(
            { ...base, kind: 'record-header', message },
            {
              kind: 'record-header',
              source: operation,
              pack_id,
              blob_id: entry.blob_id,
              purpose: pack_row.purpose,
              path: file_path,
              message,
              detail: JSON.stringify({ issues: record_issues, record_offset: entry.record_offset }),
            },
          )
        }
      }
      this.health.assert_available()
    } finally {
      await handle.close()
    }
  }

  /**
   * Remove a live record and return its extent to the correct state. The
   * caller must hold this Pack's lock and be inside a database transaction.
   */
  remove_entry_in_transaction(location_id: number): 'retired' | 'available' {
    const entry = this.db.prepare(`SELECT id, pack_id, record_offset, record_length
      FROM blob_pack_entries WHERE id = ?`).get(location_id) as
      { id: number; pack_id: string; record_offset: number; record_length: number } | undefined
    if (entry === undefined) throw new Error('Pack 记录已不存在')
    this.db.prepare('DELETE FROM blob_pack_entries WHERE id = ?').run(entry.id)
    if (this.has_readers(entry.id)) {
      this.db.prepare(`INSERT INTO blob_pack_retired_segments(location_id, pack_id, offset, length)
        VALUES (?, ?, ?, ?)`).run(entry.id, entry.pack_id, entry.record_offset, entry.record_length)
      return 'retired'
    }
    this.add_available(entry.pack_id, entry.record_offset, entry.record_length)
    return 'available'
  }

  /**
   * Release one reader. A logical deletion keeps its extent in quarantine
   * until this is the last reader; only then can it become writable again.
   */
  async release_location(location_id: number): Promise<void> {
    const lease = this.leases.get(location_id)
    if (lease === undefined) return
    if (lease.count > 1) {
      this.leases.set(location_id, { ...lease, count: lease.count - 1 })
      return
    }
    // The last reader has finished. Remove it immediately so a concurrent
    // cleanup will not quarantine space for a reader that no longer exists.
    this.leases.delete(location_id)
    await this.locks.run(lease.pack_id, async () => {
      // A new reader may have acquired the still-live entry while this release
      // waited for the Pack lock. In that case its own release owns the space.
      if (this.has_readers(location_id)) return
      with_v3_transaction(this.db, () => {
        const retired = this.db.prepare(
          'SELECT pack_id, offset, length FROM blob_pack_retired_segments WHERE location_id = ?',
        ).get(location_id) as { pack_id: string; offset: number; length: number } | undefined
        if (retired === undefined) return
        const issue = pack_layout_issue(this.db, retired.pack_id)
        if (issue !== null) {
          throw this.health.block({
            kind: 'pack-layout', operation: 'clean', pack_id: retired.pack_id, message: `Pack 布局异常: ${issue}`,
          })
        }
        this.db.prepare('DELETE FROM blob_pack_retired_segments WHERE location_id = ?').run(location_id)
        this.add_available(retired.pack_id, retired.offset, retired.length)
      })
    })
  }

  /**
   * Append a new Blob to a Pack. Returns null when this write is ineligible
   * and the caller should use the loose-file store instead.
   */
  async try_write(input: PackWriteInput): Promise<BlobMeta | null>
  async try_write(input: PackWriteInput, defer: true): Promise<BlobMeta | 'deferred' | null>
  async try_write(input: PackWriteInput, defer = false): Promise<BlobMeta | 'deferred' | null> {
    if (!this.enabled.has(input.purpose)) return null
    if (!Number.isSafeInteger(input.payload_size) || input.payload_size < 0) throw new Error('Blob 大小非法')
    if (input.payload_size > getPackThresholdBytes(this.db)) return null
    const total = record_length(input.payload_size)
    if (total > DATA_AREA_BYTES) return null
    if (!is_blob_id(input.id)) throw new Error(`非法 Blob ID: ${input.id}`)
    if (input.source.kind === 'bytes' && input.source.bytes.byteLength !== input.payload_size) {
      throw new Error('Pack 写入源数据大小不一致')
    }
    if (input.source.kind === 'file' && input.source.expected_size !== input.payload_size) {
      throw new Error('Pack 写入源文件大小不一致')
    }

    for (;;) {
      const candidate = await this.allocate_segment(input.purpose, input.payload_size, defer)
      if (!candidate) return 'deferred'
      this.health.assert_pack_not_known_bad(candidate.pack_id, 'write')
      const meta = await this.locks.run(candidate.pack_id, async () => {
        if (!this.segment_available(candidate)) return null
        return this.write_to_segment(candidate, input)
      })
      if (meta !== null) return meta
    }
  }

  /** First-fit, verified deferred admission, or serialized creation per purpose. */
  async allocate_segment(purpose: string, size: number, defer: boolean): Promise<PackSegment | null> {
    const total = record_length(size)
    const first = this.find_available_segment(purpose, total)
    if (first) return first
    return this.creation_locks.run(purpose, async () => {
      this.health.assert_available()
      const current = this.find_available_segment(purpose, total)
      if (current) return current
      const plan = defer && planPackMove(this.db, purpose, size)
      if (plan) {
        const packs = new Map<string, PackEntryLocation[]>()
        for (const { source, destination } of plan.steps) {
          if (!packs.has(source.pack_id)) packs.set(source.pack_id, [])
          packs.get(source.pack_id)!.push(source)
          if (destination && !packs.has(destination.pack_id)) packs.set(destination.pack_id, [])
        }
        for (const [id, entries] of packs) {
          await this.with_lock(id, async () => {
            await this.assert_registered_pack_healthy(id, { operation: 'write', require_layout: true })
            for (const entry of entries) {
              if (!this.db.prepare('SELECT 1 FROM blob_pack_entries WHERE id=?').get(entry.id)) continue
              await this.assert_registered_pack_healthy(id, { operation: 'write', entry, blob_id: entry.blob_id })
            }
          })
        }
        const direct = this.find_available_segment(purpose, total)
        if (direct) return direct
        const fresh = planPackMove(this.db, purpose, size)
        if (fresh) {
          // Sparse Packs may allocate new blocks on every copy. Reserve room
          // in the estimate for the loose upload, its final record and moves.
          const space = await fsp.statfs(this.blob_store.write_root(purpose), { bigint: true })
          if (space.bavail * space.bsize >= BigInt(size + total + fresh.bytes)) return null
        }
      }
      await this.create_pack(purpose)
      return this.find_available_segment(purpose, total)!
    })
  }

  segment_available(segment: PackSegment): boolean {
    return !!this.db.prepare(`SELECT 1 FROM blob_pack_available_segments
      WHERE id=? AND pack_id=? AND offset=? AND length=?`)
      .get(segment.id, segment.pack_id, segment.offset, segment.length)
  }

  find_available_segment(purpose: string, total: number): PackSegment | undefined {
    return this.db.prepare(`
      SELECT s.id, s.pack_id, s.offset, s.length
      FROM blob_pack_available_segments s JOIN blob_packs p ON p.id = s.pack_id
      WHERE p.purpose = ? AND s.length >= ?
      ORDER BY p.create_date, p.id, s.offset LIMIT 1
    `).get(purpose, total) as SegmentRow | undefined
  }

  /** Register a fresh 512MiB Pack and expose its entire data area as reusable space. */
  private async create_pack(purpose: string): Promise<void> {
    const pack_id = randomUUID()
    this.creating.add(pack_id)
    try {
      const root = await this.blob_store.ensure_write_root(purpose)
      const directory = path.join(root, '.packs')
      const target = path.join(directory, `${pack_id}.pack`)
      const created = await fsp.mkdir(directory, { recursive: true })
      if (created) await sync_directory(root)
      const handle = await fsp.open(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_RDWR, 0o600)
      try {
        await handle.truncate(PACK_FILE_BYTES)
        await reserve_pack_extent(target)
        await write_all_at(handle, encode_pack_header(pack_id), 0)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await sync_directory(directory)
      with_v3_transaction(this.db, () => {
        this.db.prepare(`INSERT INTO blob_packs(id, purpose, format_version, size, create_date)
          VALUES (?, ?, 1, ?, ?)`).run(pack_id, purpose, PACK_FILE_BYTES, Date.now())
        this.db.prepare(`INSERT INTO blob_pack_available_segments(pack_id, offset, length)
          VALUES (?, ?, ?)`).run(pack_id, PACK_HEADER_BYTES, DATA_AREA_BYTES)
      })
    } finally {
      this.creating.delete(pack_id)
    }
  }

  private async write_to_segment(segment: SegmentRow, input: PackWriteInput): Promise<BlobMeta | null> {
    const file_path = this.pack_path(segment.pack_id)
    const header = encode_record_header(input.id, input.payload_size)
    const base = {
      operation: 'write' as const,
      pack_id: segment.pack_id,
      blob_id: input.id,
      purpose: input.purpose,
      path: file_path,
    }
    await this.assert_registered_pack_healthy(segment.pack_id, {
      operation: 'write',
      blob_id: input.id,
      segment,
    })
    let handle: fsp.FileHandle
    try {
      handle = await fsp.open(file_path, 'r+')
    } catch (error) {
      throw this.health.block({
        ...base,
        kind: this.missing_error(error) ? 'pack-missing' : 'pack-unreadable',
        message: this.missing_error(error) ? 'Pack 文件缺失' : 'Pack 文件无法打开写入',
        cause: this.error_text(error),
      })
    }
    try {
      const info = await handle.stat()
      if (info.size !== PACK_FILE_BYTES) {
        throw this.health.block({
          ...base,
          kind: 'pack-size',
          message: `Pack 文件大小异常: ${file_path}`,
        })
      }
      const write_pack = async (data: Uint8Array, position: number) => {
        try {
          await write_all_at(handle, data, position)
        } catch (error) {
          throw this.health.block({
            ...base,
            kind: 'pack-io',
            message: '写入 Pack 文件失败',
            cause: this.error_text(error),
          })
        }
      }
      await write_pack(header, segment.offset)
      const payload_position = segment.offset + PACK_RECORD_HEADER_BYTES
      if (input.source.kind === 'bytes') {
        const payload = to_buffer(input.source.bytes)
        await write_pack(payload, payload_position)
      } else {
        // A local source may still be changed while this write waits for a
        // lock. Copy at most the allocated payload length, then prove there is
        // no trailing data and that the copied bytes still match the Blob ID.
        // Without both checks an oversized source could overwrite adjacent
        // live records and a same-size mutation would be committed as content
        // that does not match its content address.
        const hash = crypto.createHash('sha256')
        const source = await fsp.open(input.source.path, 'r')
        try {
          const buffer = Buffer.allocUnsafe(1024 * 1024)
          let source_offset = 0
          let destination_offset = payload_position
          while (source_offset < input.payload_size) {
            const remaining = input.payload_size - source_offset
            const result = await source.read(
              buffer, 0, Math.min(buffer.byteLength, remaining), source_offset,
            )
            if (result.bytesRead === 0) break
            const chunk = buffer.subarray(0, result.bytesRead)
            hash.update(chunk)
            await write_pack(chunk, destination_offset)
            source_offset += result.bytesRead
            destination_offset += result.bytesRead
          }
          if (source_offset !== input.payload_size) {
            throw new Error(`Pack 写入源文件大小变化: expected=${input.payload_size}, actual=${source_offset}`)
          }
          const trailing = await source.read(buffer, 0, 1, input.payload_size)
          if (trailing.bytesRead > 0) {
            throw new Error(`Pack 写入源文件大小变化: expected=${input.payload_size}, actual>${input.payload_size}`)
          }
          if (hash.digest('hex') !== input.id) {
            throw new Error('Pack 写入源文件内容与 Blob ID 不一致')
          }
        } finally {
          await source.close()
        }
      }
      try {
        await handle.sync()
      } catch (error) {
        throw this.health.block({
          ...base,
          kind: 'pack-io',
          message: '同步 Pack 文件失败',
          cause: this.error_text(error),
        })
      }
      const after = await handle.stat().catch(error => {
        throw this.health.block({
          ...base,
          kind: 'pack-unreadable',
          message: '写入后无法读取 Pack 文件状态',
          cause: this.error_text(error),
        })
      })
      if (after.size !== PACK_FILE_BYTES) {
        throw this.health.block({
          ...base,
          kind: 'pack-size',
          message: `写入后 Pack 文件大小为 ${after.size} 字节，预期 ${PACK_FILE_BYTES}`,
        })
      }
    } finally {
      await handle.close()
    }

    return with_v3_transaction(this.db, () => {
      const blob = ensure_blob_row(this.db, input.id, input.payload_size, input.metadata, input.create_date)
      this.insert_entry_in_transaction(segment, input.id, input.payload_size)
      return blob
    })
  }

  /** Caller holds the Pack lock and has synced the record. Do not renew GC clocks here. */
  insert_entry_in_transaction(segment: PackSegment, blob_id: string, size: number): number {
    this.health.assert_pack_not_known_bad(segment.pack_id, 'write')
    const total = record_length(size)
    if (segment.length < total || !this.segment_available(segment)) {
      throw new Error('Pack 可重用段在写入期间发生变化')
    }
    if (segment.length === total) {
      this.db.prepare('DELETE FROM blob_pack_available_segments WHERE id = ?').run(segment.id)
    } else {
      this.db.prepare('UPDATE blob_pack_available_segments SET offset = ?, length = ? WHERE id = ?')
        .run(segment.offset + total, segment.length - total, segment.id)
    }
    return Number(this.db.prepare(`INSERT INTO blob_pack_entries(
      pack_id, blob_id, record_offset, record_length, payload_offset, payload_length, create_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      segment.pack_id, blob_id, segment.offset, total,
      segment.offset + PACK_RECORD_HEADER_BYTES, size, Date.now(),
    ).lastInsertRowid)
  }

  private add_available(pack_id: string, offset: number, length: number): void {
    let start = offset
    let end = offset + length
    for (;;) {
      const left = this.db.prepare(`SELECT id, offset, length FROM blob_pack_available_segments
        WHERE pack_id = ? AND offset < ? ORDER BY offset DESC LIMIT 1`).get(pack_id, start) as SegmentRow | undefined
      if (left === undefined || left.offset + left.length !== start) break
      this.db.prepare('DELETE FROM blob_pack_available_segments WHERE id = ?').run(left.id)
      start = left.offset
    }
    for (;;) {
      const right = this.db.prepare(`SELECT id, offset, length FROM blob_pack_available_segments
        WHERE pack_id = ? AND offset = ?`).get(pack_id, end) as SegmentRow | undefined
      if (right === undefined) break
      this.db.prepare('DELETE FROM blob_pack_available_segments WHERE id = ?').run(right.id)
      end = right.offset + right.length
    }
    this.db.prepare(`INSERT INTO blob_pack_available_segments(pack_id, offset, length)
      VALUES (?, ?, ?)`).run(pack_id, start, end - start)
  }
}
