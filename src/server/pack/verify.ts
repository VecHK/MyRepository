import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

import { PACK_FILE_BYTES, PACK_HEADER_BYTES, PACK_RECORD_HEADER_BYTES } from '../../shared/blob-pack'
import type { V3Repository } from '../repo/repository'
import { inventoryRoots, shards, verifyHash } from '../gc/files'
import { BlobStorageBlockedError } from '../blob-health'
import { decode_pack_header, decode_record_header } from './format'
import { signature_of } from './files'

const READ_BUFFER_BYTES = 4 * 1024 * 1024
const MAX_REPORTED_ISSUES = 200

export type PackCheckIssue = {
  kind: 'pack' | 'record' | 'content' | 'pack-file' | 'loose'
  pack_id?: string
  blob_id?: string
  path?: string
  message: string
}

export type PackCheckView = {
  checked_at: number | null
  packs: number
  files: number
  bytes: number
  issues: number
  error: string | null
  report: PackCheckIssue[]
}

export function pack_check_view(repo: V3Repository): PackCheckView {
  const row = repo.db.prepare('SELECT * FROM blob_pack_check_state WHERE id = 1').get() as {
    checked_at: number | null
    packs: number
    bytes: number
    files: number
    issues: number
    error: string | null
    report: string
  }
  return {
    checked_at: row.checked_at,
    packs: row.packs,
    bytes: row.bytes,
    files: row.files,
    issues: row.issues,
    error: row.error,
    report: JSON.parse(row.report) as PackCheckIssue[],
  }
}

function save_check(repo: V3Repository, view: PackCheckView): void {
  repo.db.prepare(`UPDATE blob_pack_check_state SET checked_at=?, packs=?, bytes=?, files=?,
    issues=?, error=?, report=? WHERE id=1`).run(
    view.checked_at,
    view.packs,
    view.bytes,
    view.files,
    view.issues,
    view.error,
    JSON.stringify(view.report.slice(0, MAX_REPORTED_ISSUES)),
  )
}

class SequentialReader {
  private buffer = Buffer.allocUnsafe(READ_BUFFER_BYTES)
  private start = 0
  private end = 0
  private file_position = 0

  constructor(
    private readonly handle: fsp.FileHandle,
    private readonly file_size: number,
    private readonly signal?: AbortSignal,
  ) {}

  private async fill(): Promise<boolean> {
    if (this.file_position >= this.file_size) return false
    const read = await this.handle.read(
      this.buffer,
      0,
      Math.min(this.buffer.byteLength, this.file_size - this.file_position),
      this.file_position,
    )
    if (read.bytesRead === 0) return false
    this.file_position += read.bytesRead
    this.start = 0
    this.end = read.bytesRead
    return true
  }

  async consume(
    length: number,
    visitor?: (chunk: Buffer) => void,
    on_bytes?: (count: number) => void,
  ): Promise<void> {
    let remaining = length
    while (remaining > 0) {
      this.signal?.throwIfAborted()
      if (this.start === this.end && !(await this.fill())) {
        throw new Error('读取 Pack 时遇到文件末尾')
      }
      const take = Math.min(remaining, this.end - this.start)
      const chunk = this.buffer.subarray(this.start, this.start + take)
      this.start += take
      remaining -= take
      visitor?.(chunk)
      on_bytes?.(take)
    }
  }

  async read_exact(length: number, on_bytes?: (count: number) => void): Promise<Buffer> {
    const output = Buffer.alloc(length)
    let offset = 0
    await this.consume(length, chunk => {
      chunk.copy(output, offset)
      offset += chunk.length
    }, on_bytes)
    return output
  }
}

type VerifyEntry = {
  id: number
  blob_id: string
  record_offset: number
  record_length: number
  payload_length: number
  blob_size: number | null
}

type VerifyExtent =
  | { kind: 'entry'; offset: number; length: number; entry: VerifyEntry }
  | { kind: 'free'; offset: number; length: number }

async function verify_pack(
  repo: V3Repository,
  pack_row: { id: string; purpose: string },
  counter: { bytes: number; files: number },
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> {
  const db = repo.db
  const pack_store = repo.blobs.pack
  await pack_store.with_lock(pack_row.id, async () => {
    await pack_store.assert_registered_pack_healthy(pack_row.id, {
      operation: 'verify',
      require_layout: true,
      bypass_known_bad: true,
    })
    // The layout snapshot must be taken while writers are excluded, otherwise
    // a concurrently committed record could move between extents mid-read.
    const entries = db.prepare(`SELECT e.id, e.blob_id, e.record_offset, e.record_length,
        e.payload_length, b.size AS blob_size
      FROM blob_pack_entries e LEFT JOIN blobs b ON b.id=e.blob_id
      WHERE e.pack_id=? ORDER BY e.record_offset`).all(pack_row.id) as VerifyEntry[]
    const available = db.prepare(
      'SELECT offset, length FROM blob_pack_available_segments WHERE pack_id=?',
    ).all(pack_row.id) as Array<{ offset: number; length: number }>
    const retired = db.prepare(
      'SELECT offset, length FROM blob_pack_retired_segments WHERE pack_id=?',
    ).all(pack_row.id) as Array<{ offset: number; length: number }>
    const extents: VerifyExtent[] = [
      ...entries.map(entry => ({ kind: 'entry' as const, offset: entry.record_offset, length: entry.record_length, entry })),
      ...available.map(extent => ({ kind: 'free' as const, offset: extent.offset, length: extent.length })),
      ...retired.map(extent => ({ kind: 'free' as const, offset: extent.offset, length: extent.length })),
    ].sort((left, right) => left.offset - right.offset)
    let cursor = PACK_HEADER_BYTES
    let layout_valid = true
    for (const extent of extents) {
      if (extent.offset !== cursor || extent.length <= 0 || extent.offset + extent.length > PACK_FILE_BYTES) {
        layout_valid = false
        break
      }
      cursor += extent.length
    }
    if (cursor !== PACK_FILE_BYTES) layout_valid = false
    if (!layout_valid) {
      throw repo.blob_health.block({
        kind: 'pack-layout',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        message: 'Pack 布局不连续、越界或未覆盖完整文件，未进行深度内容校验',
      })
    }

    let file_path: string
    try {
      file_path = pack_store.pack_path(pack_row.id)
    } catch (error) {
      throw repo.blob_health.block({
        kind: 'pack-missing',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        message: `无法解析 Pack 路径: ${String(error)}`,
      })
    }
    let info
    try {
      info = await fsp.stat(file_path, { bigint: true })
    } catch (error) {
      throw repo.blob_health.block({
        kind: 'pack-missing',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        path: file_path,
        message: 'Pack 文件缺失',
        cause: error instanceof Error ? error.message : String(error),
      })
    }
    if (!info.isFile()) {
      throw repo.blob_health.block({
        kind: 'pack-unreadable',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        path: file_path,
        message: 'Pack 路径不是普通文件',
      })
    }
    counter.files += 1
    if (info.size !== BigInt(PACK_FILE_BYTES)) {
      throw repo.blob_health.block({
        kind: 'pack-size',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        path: file_path,
        message: `Pack 大小为 ${info.size} 字节，预期 ${PACK_FILE_BYTES}`,
      })
    }
    if (entries.length === 0) {
      // An empty reusable Pack has no live content to verify. Checking its
      // header is enough; reading all 512MiB would prove nothing.
      try {
        const handle = await fsp.open(file_path, 'r')
        try {
          const header = Buffer.alloc(PACK_HEADER_BYTES)
          const read = await handle.read(header, 0, PACK_HEADER_BYTES, 0)
          counter.bytes += read.bytesRead
          progress(counter.bytes)
          if (read.bytesRead !== PACK_HEADER_BYTES) {
            throw repo.blob_health.block({
              kind: 'pack-size',
              operation: 'verify',
              pack_id: pack_row.id,
              purpose: pack_row.purpose,
              path: file_path,
              message: `Pack 头读取不完整: ${read.bytesRead}/${PACK_HEADER_BYTES} 字节`,
            })
          }
          const header_issues = decode_pack_header(header, pack_row.id).issues
          if (header_issues.length > 0) {
            const message = `Pack 头异常: ${header_issues.join('；')}`
            throw repo.blob_health.block(
              {
                kind: 'pack-header',
                operation: 'verify',
                pack_id: pack_row.id,
                purpose: pack_row.purpose,
                path: file_path,
                message,
              },
              {
                kind: 'pack-header',
                source: 'verify',
                pack_id: pack_row.id,
                purpose: pack_row.purpose,
                path: file_path,
                message,
                detail: JSON.stringify({ issues: header_issues }),
              },
            )
          }
        } finally {
          await handle.close()
        }
      } catch (error) {
        if (signal.aborted) throw error
        if (error instanceof BlobStorageBlockedError) throw error
        throw repo.blob_health.block({
          kind: 'pack-size',
          operation: 'verify',
          pack_id: pack_row.id,
          purpose: pack_row.purpose,
          path: file_path,
          message: '读取 Pack 头失败',
          cause: error instanceof Error ? error.message : String(error),
        })
      }
      repo.blob_health.resolve_pack_incidents(pack_row.id)
      return
    }
    let handle: fsp.FileHandle
    try {
      handle = await fsp.open(file_path, 'r')
    } catch (error) {
      if (signal.aborted) throw error
      throw repo.blob_health.block({
        kind: 'pack-unreadable',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        path: file_path,
        message: 'Pack 文件无法打开',
        cause: error instanceof Error ? error.message : String(error),
      })
    }
    try {
      const reader = new SequentialReader(handle, Number(info.size), signal)
      const header = await reader.read_exact(PACK_HEADER_BYTES, count => {
        counter.bytes += count
        progress(counter.bytes)
      })
      const header_issues = decode_pack_header(header, pack_row.id).issues
      if (header_issues.length > 0) {
        const message = `Pack 头异常: ${header_issues.join('；')}`
        throw repo.blob_health.block(
          {
            kind: 'pack-header',
            operation: 'verify',
            pack_id: pack_row.id,
            purpose: pack_row.purpose,
            path: file_path,
            message,
          },
          {
            kind: 'pack-header',
            source: 'verify',
            pack_id: pack_row.id,
            purpose: pack_row.purpose,
            path: file_path,
            message,
            detail: JSON.stringify({ issues: header_issues }),
          },
        )
      }
      for (const extent of extents) {
        signal.throwIfAborted()
        if (extent.kind === 'free') {
          await reader.consume(extent.length, undefined, count => {
            counter.bytes += count
            progress(counter.bytes)
          })
          continue
        }
        const { entry } = extent
        const raw = await reader.read_exact(PACK_RECORD_HEADER_BYTES, count => {
          counter.bytes += count
          progress(counter.bytes)
        })
        const decoded = decode_record_header(raw)
        const record_issues = [...decoded.issues]
        const header = decoded.header
        if (header !== null) {
          if (header.blob_id !== entry.blob_id) {
            record_issues.push('记录头 Blob ID 与数据库不一致')
          }
          if (header.payload_bytes !== entry.payload_length) {
            record_issues.push('记录头 payload 长度与数据库不一致')
          }
          if (header.record_bytes !== entry.record_length) {
            record_issues.push('记录头记录长度与数据库不一致')
          }
        }
        if (record_issues.length > 0) {
          const message = `Pack 记录头异常: ${[...new Set(record_issues)].join('；')}`
          throw repo.blob_health.block(
            {
              kind: 'record-header',
              operation: 'verify',
              pack_id: pack_row.id,
              blob_id: entry.blob_id,
              purpose: pack_row.purpose,
              path: file_path,
              message,
            },
            {
              kind: 'record-header',
              source: 'verify',
              pack_id: pack_row.id,
              blob_id: entry.blob_id,
              purpose: pack_row.purpose,
              path: file_path,
              message,
              detail: JSON.stringify({ issues: record_issues, record_offset: entry.record_offset }),
            },
          )
        }
        if (entry.blob_size === null) {
          throw repo.blob_health.block({
            kind: 'record-header',
            operation: 'verify',
            pack_id: pack_row.id,
            blob_id: entry.blob_id,
            purpose: pack_row.purpose,
            path: file_path,
            message: 'Blob 元数据缺失',
          })
        } else if (entry.blob_size !== entry.payload_length) {
          throw repo.blob_health.block({
            kind: 'record-header',
            operation: 'verify',
            pack_id: pack_row.id,
            blob_id: entry.blob_id,
            purpose: pack_row.purpose,
            path: file_path,
            message: '登记大小与 Pack 记录不一致',
          })
        }
        const hash = crypto.createHash('sha256')
        await reader.consume(entry.payload_length, chunk => hash.update(chunk), count => {
          counter.bytes += count
          progress(counter.bytes)
        })
        const extra = entry.record_length - PACK_RECORD_HEADER_BYTES - entry.payload_length
        if (extra > 0) {
          await reader.consume(extra, undefined, count => {
            counter.bytes += count
            progress(counter.bytes)
          })
        }
        const digest = hash.digest('hex')
        if (digest !== entry.blob_id) {
          const message = 'payload 的 SHA-256 与 Blob ID 不一致'
          throw repo.blob_health.block(
            {
              kind: 'payload-hash',
              operation: 'verify',
              pack_id: pack_row.id,
              blob_id: entry.blob_id,
              purpose: pack_row.purpose,
              path: file_path,
              message,
            },
            {
              kind: 'payload-hash',
              source: 'verify',
              pack_id: pack_row.id,
              blob_id: entry.blob_id,
              purpose: pack_row.purpose,
              path: file_path,
              message,
              detail: JSON.stringify({
                expected: entry.blob_id,
                actual: digest,
                payload_offset: entry.record_offset + PACK_RECORD_HEADER_BYTES,
                payload_length: entry.payload_length,
              }),
            },
          )
        }
      }
    } catch (error) {
      if (signal.aborted) throw error
      if (error instanceof BlobStorageBlockedError) throw error
      throw repo.blob_health.block({
        kind: 'pack-size',
        operation: 'verify',
        pack_id: pack_row.id,
        purpose: pack_row.purpose,
        path: file_path,
        message: '读取 Pack 内容失败',
        cause: error instanceof Error ? error.message : String(error),
      })
    } finally {
      await handle.close()
    }
    repo.blob_health.resolve_pack_incidents(pack_row.id)
  })
}

async function verify_loose(
  repo: V3Repository,
  registered_pack_ids: ReadonlySet<string>,
  missing_candidates: readonly string[],
  seen_loose: Set<string>,
  issues: PackCheckIssue[],
  counter: { bytes: number; files: number },
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> {
  const pack_file_name = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.pack$/
  for (const location of await repo.blob_store.read_locations()) {
    let entries
    try {
      entries = await fsp.readdir(path.join(location.root, '.packs'), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const match = entry.name.match(pack_file_name)
      if (match === null || registered_pack_ids.has(match[1]!)) continue
      if (repo.blobs.pack.is_creating_pack(match[1]!)) continue
      if (repo.db.prepare('SELECT 1 FROM blob_packs WHERE id = ?').get(match[1]!) !== undefined) continue
      issues.push({
        kind: 'pack-file',
        path: path.join(location.root, '.packs', entry.name),
        message: '发现未登记的 Pack 文件；没有数据库布局，无法校验其内部记录',
      })
    }
  }
  const roots = await inventoryRoots(repo.blob_store)
  for (const root of roots) {
    for await (const file of shards(repo.blob_store, root, signal)) {
      signal.throwIfAborted()
      seen_loose.add(file.blob_id)
      const file_path = repo.blob_store.path_for_blob(file.root, file.blob_id)
      let ok = false
      let message: string | null = null
      try {
        ok = await verifyHash(file_path, file.blob_id, signal)
        if (!ok) {
          message = '文件的 SHA-256 与 Blob ID 不一致'
          repo.blob_health.record_incident({
            kind: 'loose-hash',
            source: 'verify',
            blob_id: file.blob_id,
            path: file_path,
            message,
            detail: JSON.stringify({ expected: file.blob_id }),
          })
        } else {
          repo.blob_health.resolve_loose_incidents(file.blob_id, file_path)
        }
      } catch (error) {
        if (signal.aborted) throw error
        message = `读取失败: ${error instanceof Error ? error.message : String(error)}`
      }
      counter.files += 1
      counter.bytes += file.size
      progress(counter.bytes)
      if (message !== null) {
        issues.push({ kind: 'loose', blob_id: file.blob_id, path: file_path, message })
      }
    }
  }
  // Existing files are hashed above; also account for registered Blobs whose
  // only expected copy is a loose file that is no longer present. Without this,
  // a repository missing a loose file can still show a clean deep-check result.
  // Compare against the candidate snapshot taken at the start of verification,
  // not against Blobs registered while verification was running.
  for (const blob_id of missing_candidates) {
    if (!seen_loose.has(blob_id)) {
      issues.push({ kind: 'loose', blob_id, message: '旧独立文件缺失' })
    }
  }
}

/**
 * Deep verification reads every live Pack record plus every existing loose
 * file. It never repairs or deletes data and is manually triggered only.
 */
export async function verify_blob_storage(
  repo: V3Repository,
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<PackCheckView> {
  const issues: PackCheckIssue[] = []
  const counter = { bytes: 0, files: 0 }
  const seen_loose = new Set<string>()
  const missing_candidates = (repo.db.prepare(`SELECT b.id FROM blobs b
    WHERE NOT EXISTS (SELECT 1 FROM blob_pack_entries e WHERE e.blob_id = b.id)
    ORDER BY b.id`).all() as Array<{ id: string }>).map(row => row.id)
  let packs: Array<{ id: string; purpose: string }> = []
  const registered_pack_ids = new Set<string>()
  try {
    packs = repo.db.prepare('SELECT id, purpose FROM blob_packs ORDER BY create_date, id')
      .all() as Array<{ id: string; purpose: string }>
    for (const pack of packs) registered_pack_ids.add(pack.id)
    for (const pack of packs) {
      signal.throwIfAborted()
      await verify_pack(repo, pack, counter, signal, progress)
    }
    await verify_loose(repo, registered_pack_ids, missing_candidates, seen_loose, issues, counter, signal, progress)
    const view: PackCheckView = {
      checked_at: Date.now(),
      packs: packs.length,
      files: counter.files,
      bytes: counter.bytes,
      issues: issues.length,
      error: null,
      report: issues,
    }
    save_check(repo, view)
    return view
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const view: PackCheckView = {
      checked_at: Date.now(),
      packs: packs.length,
      files: counter.files,
      bytes: counter.bytes,
      issues: issues.length,
      error: message,
      report: issues,
    }
    save_check(repo, view)
    throw error
  }
}
