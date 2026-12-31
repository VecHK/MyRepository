import fs from 'node:fs'
import fsp from 'node:fs/promises'
import type { Readable } from 'node:stream'

import type { BlobMeta } from '../shared/item'
import { is_blob_id, sha256_buffer } from './blobs'
import { assert_valid_purpose, type BlobStore } from './blob-store'
import { with_v3_transaction, type V3Database } from './db'
import { renewBlob } from './gc/references'
import { KeyedMutex } from './pack/lock'
import { PackStore } from './pack/store'
import type { BlobPackConfig } from './pack/config'
import { pack_file_readable } from './pack/files'

export type OpenBlobHandle = {
  id: string
  size: number
  storage: 'loose' | 'pack'
  /** Present only for legacy loose files; packed Blobs are addressed by range. */
  loose_path?: string
  /** Open a byte range of the Blob payload. The last reader to close releases the handle. */
  create_stream(start: number, end_inclusive: number): Readable
  release(): void
}

type BlobMetadata = Pick<BlobMeta, 'mime' | 'width' | 'height'>

export class BlobService {
  readonly pack: PackStore
  private readonly per_blob = new KeyedMutex()

  constructor(
    private readonly db: V3Database,
    private readonly blob_store: BlobStore,
    pack_config: BlobPackConfig,
  ) {
    this.pack = new PackStore(db, blob_store, pack_config)
    this.pack.recover()
  }

  get config() {
    return this.blob_store.config
  }

  pin(blob_id: string): () => void {
    return this.blob_store.pin(blob_id)
  }

  /** Serialize content-level operations with GC removing the last copy. */
  async with_blob_lock<T>(blob_id: string, fn: () => Promise<T>): Promise<T> {
    return this.per_blob.run(blob_id, fn)
  }

  /** Fill missing image geometry once content-based metadata becomes available. */
  private upgrade_metadata(id: string, metadata: BlobMetadata): void {
    if (!metadata.mime.startsWith('image/') || metadata.width === null || metadata.height === null) return
    this.db.prepare(`UPDATE blobs SET mime = ?, width = ?, height = ?
      WHERE id = ? AND width IS NULL AND height IS NULL`)
      .run(metadata.mime, metadata.width, metadata.height, id)
  }

  private register_blob(
    id: string,
    size: number,
    metadata: BlobMetadata,
    create_date: number = Date.now(),
  ): BlobMeta {
    return with_v3_transaction(this.db, () => {
      this.upgrade_metadata(id, metadata)
      this.db.prepare(`INSERT OR IGNORE INTO blobs(id, size, mime, width, height, create_date)
        VALUES (?, ?, ?, ?, ?, ?)`).run(id, size, metadata.mime, metadata.width, metadata.height, create_date)
      const meta = this.db.prepare(
        'SELECT id, size, mime, width, height FROM blobs WHERE id = ?',
      ).get(id) as BlobMeta
      renewBlob(this.db, id)
      return meta
    })
  }

  private async readable_location(id: string): Promise<'pack' | 'loose' | null> {
    for (const location of this.pack.entries_for_blob(id)) {
      try {
        if (await pack_file_readable(this.pack.pack_path(location.pack_id))) return 'pack'
      } catch {
        // Missing or temporarily unavailable Pack: another copy may still exist.
      }
    }
    if (await this.blob_store.resolve_path(id)) return 'loose'
    return null
  }

  private async existing_meta(id: string, metadata: BlobMetadata): Promise<BlobMeta | null> {
    const row = this.db.prepare(
      'SELECT id, size, mime, width, height FROM blobs WHERE id = ?',
    ).get(id) as BlobMeta | undefined
    if (row === undefined) return null
    return with_v3_transaction(this.db, () => {
      this.upgrade_metadata(id, metadata)
      renewBlob(this.db, id)
      return this.db.prepare(
        'SELECT id, size, mime, width, height FROM blobs WHERE id = ?',
      ).get(id) as BlobMeta
    })
  }

  async write_bytes(
    bytes: Uint8Array,
    metadata: BlobMetadata,
    purpose: string,
    options: { create_date?: number } = {},
  ): Promise<BlobMeta> {
    assert_valid_purpose(purpose)
    if (bytes.byteLength === 0) throw new Error('不能上传空文件')
    const id = await sha256_buffer(bytes)
    return this.per_blob.run(id, async () => {
      const existing = await this.readable_location(id)
      if (existing !== null) {
        return await this.existing_meta(id, metadata)
          ?? this.register_blob(id, bytes.byteLength, metadata, options.create_date)
      }
      const packed = await this.pack.try_write({
        id,
        payload_size: bytes.byteLength,
        metadata,
        purpose,
        source: { kind: 'bytes', bytes },
        ...(options.create_date === undefined ? {} : { create_date: options.create_date }),
      })
      if (packed !== null) return packed
      const blob = await this.blob_store.write_bytes(bytes, metadata, purpose)
      return this.register_blob(blob.id, blob.size, metadata, options.create_date)
    })
  }

  async write_staged_file(
    source_path: string,
    id: string,
    metadata: BlobMetadata,
    purpose: string,
    expected_size: number,
    options: { create_date?: number } = {},
  ): Promise<BlobMeta> {
    assert_valid_purpose(purpose)
    if (!is_blob_id(id)) throw new Error(`非法 Blob ID: ${id}`)
    const source = await fsp.stat(source_path)
    if (!source.isFile()) throw new Error(`上传临时文件不是普通文件: ${source_path}`)
    if (source.size === 0) throw new Error('不能上传空文件')
    if (source.size !== expected_size) {
      throw new Error(`上传临时文件大小不一致: expected=${expected_size}, actual=${source.size}`)
    }
    return this.per_blob.run(id, async () => {
      const existing = await this.readable_location(id)
      if (existing !== null) {
        return await this.existing_meta(id, metadata)
          ?? this.register_blob(id, expected_size, metadata, options.create_date)
      }
      const packed = await this.pack.try_write({
        id,
        payload_size: expected_size,
        metadata,
        purpose,
        source: { kind: 'file', path: source_path, expected_size },
        ...(options.create_date === undefined ? {} : { create_date: options.create_date }),
      })
      if (packed !== null) return packed
      const blob = await this.blob_store.write_staged_file(source_path, id, metadata, purpose, expected_size)
      return this.register_blob(blob.id, blob.size, metadata, options.create_date)
    })
  }

  async exists(blob_id: string): Promise<boolean> {
    if (!is_blob_id(blob_id)) return false
    return (await this.readable_location(blob_id)) !== null
  }

  /**
   * Open a reader for the Blob. Pack locations acquire a location lease before
   * any async work, so deletion can move the extent to quarantine but never
   * invalidate a reader that has already selected it.
   */
  async open(blob_id: string): Promise<OpenBlobHandle | null> {
    if (!is_blob_id(blob_id)) return null
    const meta = this.db.prepare(
      'SELECT id, size, mime, width, height FROM blobs WHERE id = ?',
    ).get(blob_id) as BlobMeta | undefined
    if (meta === undefined) return null

    for (const candidate of this.pack.entries_for_blob(blob_id)) {
      const location = this.pack.acquire_location(candidate.id)
      if (location === null) continue
      const release_pin = this.blob_store.pin(blob_id)
      let released = false
      const release = () => {
        if (released) return
        released = true
        release_pin()
        void this.pack.release_location(location.id).catch(error => {
          console.error('释放 Pack 读取租约失败', error)
        })
      }
      try {
        const file_path = this.pack.pack_path(location.pack_id)
        if (!(await pack_file_readable(file_path))) throw new Error('Pack 文件不可用')
        return {
          id: blob_id,
          size: location.payload_length,
          storage: 'pack',
          create_stream: (start, end) => fs.createReadStream(file_path, {
            start: location.payload_offset + start,
            end: location.payload_offset + end,
          }),
          release,
        }
      } catch {
        release()
      }
    }

    const release_pin = this.blob_store.pin(blob_id)
    let file_path: string | null = null
    try {
      file_path = await this.blob_store.resolve_path(blob_id)
    } catch {
      file_path = null
    }
    if (file_path === null) {
      release_pin()
      return null
    }
    const info = await fsp.stat(file_path).catch(() => null)
    if (info === null || !info.isFile()) {
      release_pin()
      return null
    }
    let released = false
    const release = () => {
      if (released) return
      released = true
      release_pin()
    }
    const loose_path = file_path
    return {
      id: blob_id,
      size: Number(info.size),
      storage: 'loose',
      loose_path,
      create_stream: (start, end) => fs.createReadStream(loose_path, { start, end }),
      release,
    }
  }

  async read_all(blob_id: string): Promise<Buffer | null> {
    const handle = await this.open(blob_id)
    if (handle === null) return null
    try {
      return await this.read_handle(handle)
    } finally {
      handle.release()
    }
  }

  /** Return the source representation expected by image renderers. */
  async image_source(blob_id: string): Promise<
    | { source_path: string }
    | { source_bytes: Buffer }
    | null
  > {
    const handle = await this.open(blob_id)
    if (handle === null) return null
    try {
      if (handle.storage === 'loose' && handle.loose_path !== undefined) {
        return { source_path: handle.loose_path }
      }
      return { source_bytes: await this.read_handle(handle) }
    } finally {
      handle.release()
    }
  }

  private async read_handle(handle: OpenBlobHandle): Promise<Buffer> {
    if (handle.size === 0) return Buffer.alloc(0)
    const chunks: Buffer[] = []
    const stream = handle.create_stream(0, handle.size - 1)
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks)
  }
}
