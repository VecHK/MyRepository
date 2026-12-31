import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import crypto, { randomUUID } from 'node:crypto'

import type { BlobMeta } from '../../shared/item'
import {
  PACK_FILE_BYTES,
  PACK_HEADER_BYTES,
  PACK_RECORD_HEADER_BYTES,
} from '../../shared/blob-pack'
import { is_blob_id } from '../blobs'
import type { BlobStore } from '../blob-store'
import { with_v3_transaction, type V3Database } from '../db'
import { renewBlob } from '../gc/references'
import type { BlobPackConfig } from './config'
import {
  decode_pack_header,
  encode_pack_header,
  encode_record_header,
  record_length,
} from './format'
import { KeyedMutex } from './lock'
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

type AvailableCandidate = {
  segment_id: number
  pack_id: string
  offset: number
  length: number
}

function assert_pack_path_safe(pack_id: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(pack_id)) {
    throw new Error(`非法 Pack ID: ${pack_id}`)
  }
}

function to_buffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

async function write_all_at(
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
  let handle
  try {
    handle = await fsp.open(directory, fs.constants.O_RDONLY)
    await handle.sync()
  } catch {
    // Directory fsync is not available on every supported filesystem.
  } finally {
    await handle?.close().catch(() => undefined)
  }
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

  constructor(
    private readonly db: V3Database,
    private readonly blob_store: BlobStore,
    config: BlobPackConfig,
  ) {
    this.enabled = new Set(config.purposes)
  }

  /** A process restart leaves no valid readers, so quarantine can be released. */
  recover(): void {
    const available = this.db.prepare(
      'SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?',
    ).get('table', 'blob_pack_retired_segments')
    if (available === undefined) return
    const retired = this.db.prepare(
      'SELECT location_id, pack_id, offset, length FROM blob_pack_retired_segments ORDER BY pack_id, offset',
    ).all() as Array<{ location_id: number; pack_id: string; offset: number; length: number }>
    if (retired.length === 0) return
    with_v3_transaction(this.db, () => {
      for (const segment of retired) {
        this.db.prepare('DELETE FROM blob_pack_retired_segments WHERE location_id = ?').run(segment.location_id)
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

  is_creating_pack(pack_id: string): boolean {
    return this.creating.has(pack_id)
  }

  /** Serialize a physical write or structural maintenance against one Pack. */
  async with_lock<T>(pack_id: string, fn: () => Promise<T> | T): Promise<T> {
    return this.locks.run(pack_id, async () => await fn())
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
        this.db.prepare('DELETE FROM blob_pack_retired_segments WHERE location_id = ?').run(location_id)
        this.add_available(retired.pack_id, retired.offset, retired.length)
      })
    })
  }

  /**
   * Append a new Blob to a Pack. Returns null when this write is ineligible
   * and the caller should use the loose-file store instead.
   */
  async try_write(input: PackWriteInput): Promise<BlobMeta | null> {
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
      const candidate = this.find_available_segment(input.purpose, total)
      if (candidate === undefined) {
        // Multiple different-content writes can see an empty purpose at once.
        // Serialize the "still no segment -> create" decision per purpose so
        // they share one new Pack instead of leaving N-1 empty 512MiB files.
        await this.creation_locks.run(input.purpose, async () => {
          if (this.find_available_segment(input.purpose, total) !== undefined) return
          await this.create_pack(input.purpose)
        })
        continue
      }
      const meta = await this.locks.run(candidate.pack_id, async () => {
        const segment = this.db.prepare(
          'SELECT id, pack_id, offset, length FROM blob_pack_available_segments WHERE id = ?',
        ).get(candidate.segment_id) as SegmentRow | undefined
        if (
          segment === undefined
          || segment.pack_id !== candidate.pack_id
          || segment.offset !== candidate.offset
          || segment.length < total
        ) return null
        return this.write_to_segment(segment, input)
      })
      if (meta !== null) return meta
    }
  }

  private find_available_segment(purpose: string, total: number): AvailableCandidate | undefined {
    return this.db.prepare(`
      SELECT s.id AS segment_id, s.pack_id, s.offset, s.length
      FROM blob_pack_available_segments s JOIN blob_packs p ON p.id = s.pack_id
      WHERE p.purpose = ? AND s.length >= ?
      ORDER BY p.create_date, p.id, s.offset LIMIT 1
    `).get(purpose, total) as AvailableCandidate | undefined
  }

  /** Register a fresh 512MiB Pack and expose its entire data area as reusable space. */
  private async create_pack(purpose: string): Promise<void> {
    const pack_id = randomUUID()
    this.creating.add(pack_id)
    try {
      const root = await this.blob_store.ensure_write_root(purpose)
      const directory = path.join(root, '.packs')
      const target = path.join(directory, `${pack_id}.pack`)
      await fsp.mkdir(directory, { recursive: true })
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
    const total = record_length(input.payload_size)
    const header = encode_record_header(input.id, input.payload_size)
    const handle = await fsp.open(file_path, 'r+')
    try {
      const info = await handle.stat()
      if (info.size !== PACK_FILE_BYTES) throw new Error(`Pack 文件大小异常: ${file_path}`)
      await write_all_at(handle, header, segment.offset)
      const payload_position = segment.offset + PACK_RECORD_HEADER_BYTES
      if (input.source.kind === 'bytes') {
        const payload = to_buffer(input.source.bytes)
        await write_all_at(handle, payload, payload_position)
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
            await write_all_at(handle, chunk, destination_offset)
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
      await handle.sync()
    } finally {
      await handle.close()
    }

    return with_v3_transaction(this.db, () => {
      const current = this.db.prepare(
        'SELECT id, pack_id, offset, length FROM blob_pack_available_segments WHERE id = ?',
      ).get(segment.id) as SegmentRow | undefined
      if (
        current === undefined
        || current.pack_id !== segment.pack_id
        || current.offset !== segment.offset
        || current.length < total
      ) throw new Error('Pack 可重用段在写入期间发生变化')
      if (current.length === total) {
        this.db.prepare('DELETE FROM blob_pack_available_segments WHERE id = ?').run(current.id)
      } else {
        this.db.prepare(
          'UPDATE blob_pack_available_segments SET offset = ?, length = ? WHERE id = ?',
        ).run(current.offset + total, current.length - total, current.id)
      }
      const blob = ensure_blob_row(this.db, input.id, input.payload_size, input.metadata, input.create_date)
      this.db.prepare(`INSERT INTO blob_pack_entries(
        pack_id, blob_id, record_offset, record_length, payload_offset, payload_length, create_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        segment.pack_id,
        input.id,
        segment.offset,
        total,
        segment.offset + PACK_RECORD_HEADER_BYTES,
        input.payload_size,
        Date.now(),
      )
      return blob
    })
  }

  private add_available(pack_id: string, offset: number, length: number): void {
    let start = offset
    let end = offset + length
    for (;;) {
      const left = this.db.prepare(`SELECT id, offset, length FROM blob_pack_available_segments
        WHERE pack_id = ? AND offset + length = ?`).get(pack_id, start) as SegmentRow | undefined
      if (left === undefined) break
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
