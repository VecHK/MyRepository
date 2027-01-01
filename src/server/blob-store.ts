import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import type { BlobMeta } from '../shared/item'
import { is_blob_id, sha256_buffer } from './blobs'
import { LooseIntegrityError, repair_loose_file, verify_loose_file } from './loose-file'
import type { StorageLock } from './storage-lock'

export const SOURCE_PURPOSE = 'source'
export const PURPOSE_PATTERN = /^[a-z0-9_-]+$/
export const PURPOSE_RULE = '小写字母、数字、下划线和减号'

export type BlobStorageConfig = {
  /** Default blob base. `<base>/<purpose>/...` is used when no custom location matches. */
  blob_storage_path: string
  /** Optional purpose -> direct blob root mapping. `source` is reserved. */
  blob_storage_locations: Readonly<Record<string, string>>
}

export function is_valid_purpose(value: string): boolean {
  return PURPOSE_PATTERN.test(value)
}

export function assert_valid_purpose(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !is_valid_purpose(value)) {
    throw new Error(`非法 blob purpose: ${JSON.stringify(value)}；只能使用${PURPOSE_RULE}`)
  }
}

function assert_config_locations(config: BlobStorageConfig): void {
  for (const [purpose, location] of Object.entries(config.blob_storage_locations)) {
    if (purpose === SOURCE_PURPOSE) {
      throw new Error('blob_storage_locations 不能配置 source；source 固定在 <blob_storage_path>/source')
    }
    assert_valid_purpose(purpose)
    if (typeof location !== 'string' || location.trim() === '') {
      throw new Error(`blob_storage_locations.${purpose} 必须是非空路径`)
    }
  }
}

/**
 * A hard startup check. A configured purpose must never also have its legacy
 * default directory: two places for one purpose would make writes ambiguous.
 */
export function assert_no_blob_location_conflicts(config: BlobStorageConfig): void {
  assert_config_locations(config)
  const conflicts: string[] = []
  for (const purpose of Object.keys(config.blob_storage_locations)) {
    const default_root = path.join(config.blob_storage_path, purpose)
    if (fs.existsSync(default_root)) {
      conflicts.push(
        `purpose ${JSON.stringify(purpose)} 同时存在：\n` +
          `  自定义 location: ${config.blob_storage_locations[purpose]}\n` +
          `  默认目录: ${default_root}\n` +
          `请把两处文件合并/移走并删除多余目录，之后才能启动。`,
      )
    }
  }
  const roots = [
    { label: 'blob_storage_path', root: config.blob_storage_path },
    ...Object.entries(config.blob_storage_locations).map(([purpose, root]) => ({
      label: `blob_storage_locations.${purpose}`,
      root,
    })),
  ]
  for (let index = 0; index < roots.length; index += 1) {
    for (let other_index = index + 1; other_index < roots.length; other_index += 1) {
      const left = roots[index]!
      const right = roots[other_index]!
      if (!is_path_inside(left.root, right.root) && !is_path_inside(right.root, left.root)) {
        continue
      }
      conflicts.push(
        `${left.label} 与 ${right.label} 存在包含关系（仅允许互相独立的位置）:\n` +
          `  ${left.label}: ${path.resolve(left.root)}\n` +
          `  ${right.label}: ${path.resolve(right.root)}`,
      )
    }
  }
  if (conflicts.length > 0) {
    throw new Error(
      `blob purpose 位置冲突（不会自动解决，也没有跳过选项）:\n${conflicts.join('\n')}`,
    )
  }
}

export async function assert_blob_storage_locations_available(
  config: BlobStorageConfig,
): Promise<void> {
  assert_config_locations(config)
  for (const [purpose, root] of Object.entries(config.blob_storage_locations)) {
    let stat
    try {
      stat = await fsp.stat(root)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(
          `blob 存储位置不存在：purpose=${purpose}, path=${root}。请先创建这个目录（不会自动创建或回退）。`,
          { cause: error },
        )
      }
      throw new Error(
        `blob 存储位置不可访问：purpose=${purpose}, path=${root}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }
    if (!stat.isDirectory()) {
      throw new Error(`blob 存储位置不是目录：purpose=${purpose}, path=${root}`)
    }
  }
}

/**
 * Prepare the blob base at startup. A custom location is deliberately not
 * created here: an unmounted SSD/HDD path must not turn into a directory on
 * the wrong filesystem. It is checked again when a write targets it.
 */
export async function prepare_blob_storage(config: BlobStorageConfig): Promise<void> {
  assert_no_blob_location_conflicts(config)
  await assert_blob_storage_locations_available(config)
  await fsp.mkdir(path.join(config.blob_storage_path, SOURCE_PURPOSE), { recursive: true })
}

type LooseDamage = { path: string; purpose: string; error?: unknown }

export class BlobStore {
  readonly config: BlobStorageConfig
  private active = new Map<string, number>()
  private readonly verified = new Map<string, string>()

  pin(id: string) {
    this.active.set(id, (this.active.get(id) ?? 0) + 1)
    return () => {
      const remaining = (this.active.get(id) ?? 1) - 1
      if (remaining) this.active.set(id, remaining)
      else this.active.delete(id)
    }
  }

  inUse(id: string) { return this.active.has(id) }

  constructor(config: BlobStorageConfig, private readonly storageLock?: StorageLock) {
    assert_config_locations(config)
    this.config = config
  }

  /** The root a new blob of this purpose must be written to. */
  write_root(purpose: string): string {
    assert_valid_purpose(purpose)
    if (purpose === SOURCE_PURPOSE) {
      return path.join(this.config.blob_storage_path, SOURCE_PURPOSE)
    }
    if (this.has_custom_location(purpose)) {
      return this.config.blob_storage_locations[purpose]!
    }
    return path.join(this.config.blob_storage_path, purpose)
  }

  /** Whether a purpose has an explicit configured location. */
  has_custom_location(purpose: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.config.blob_storage_locations, purpose)
  }

  path_for_blob(root: string, blob_id: string): string {
    if (!is_blob_id(blob_id)) throw new Error(`非法 blob id: ${blob_id}`)
    return path.join(root, blob_id.slice(0, 2), blob_id.slice(2, 4), blob_id)
  }

  /**
   * All candidate roots in read order: every other purpose (custom locations,
   * then default purpose directories), and source last.
   */
  async read_locations(): Promise<Array<{ root: string; purpose: string }>> {
    const roots: string[] = []
    const seen = new Set<string>()
    const purposes = new Map<string, string>()
    const add = (root: string, purpose: string) => {
      const resolved = path.resolve(root)
      if (seen.has(resolved)) return
      seen.add(resolved)
      roots.push(resolved)
      purposes.set(resolved, purpose)
    }

    for (const [purpose, root] of Object.entries(this.config.blob_storage_locations)) add(root, purpose)

    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fsp.readdir(this.config.blob_storage_path, { withFileTypes: true })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') throw error
    }
    for (const entry of entries
      .filter(entry => entry.isDirectory()
        && entry.name !== SOURCE_PURPOSE
        && is_valid_purpose(entry.name))
      .sort((left, right) => left.name.localeCompare(right.name))) {
      add(path.join(this.config.blob_storage_path, entry.name), entry.name)
    }

    add(path.join(this.config.blob_storage_path, SOURCE_PURPOSE), SOURCE_PURPOSE)
    return roots.map(root => ({ root, purpose: purposes.get(root)! }))
  }

  /** All candidate roots in read order. */
  async read_roots(): Promise<string[]> {
    return (await this.read_locations()).map(location => location.root)
  }

  /** Only probe the requested ID. A bad copy must not mask a healthy fallback. */
  async find_loose(
    blob_id: string,
    expected_size?: number,
    known_bad?: ReadonlySet<string>,
    verify_again = false,
  ): Promise<{ damage: LooseDamage[] } & ({ path: null } | { path: string; signature: string })> {
    const damage: LooseDamage[] = []
    let healthy: { path: string; signature: string } | undefined
    for (const { root, purpose } of await this.read_locations()) {
      const candidate = this.path_for_blob(root, blob_id)
      if (known_bad?.has(candidate)) {
        // Already recorded; never create another incident from a cached fact.
        damage.push({ path: candidate, purpose })
        continue
      }
      if (healthy) continue
      try {
        const signature = await verify_loose_file(candidate, blob_id, expected_size, verify_again ? undefined : this.verified)
        healthy = { path: candidate, signature }
        // A re-upload can repair a known bad copy later in the read order.
        if (!verify_again || !known_bad?.size) break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          damage.push({ path: candidate, purpose, error })
        }
      }
    }
    return healthy ? { ...healthy, damage } : { path: null, damage }
  }

  async resolve_path(blob_id: string): Promise<string | null> {
    if (!is_blob_id(blob_id)) return null
    return (await this.find_loose(blob_id)).path
  }

  async repair_loose(
    blob_id: string,
    damage: LooseDamage,
    size: number,
    source: Uint8Array | string,
  ): Promise<void> {
    const root = await this.ensure_write_root(damage.purpose)
    const target = this.path_for_blob(path.resolve(root), blob_id)
    if (target !== damage.path) throw new Error('待修复的 Blob 存储位置已变更')
    const release = this.pin(blob_id)
    try {
      for (const dir of [path.dirname(path.dirname(target)), path.dirname(target)]) {
        if (!(await fsp.lstat(dir)).isDirectory()) throw new Error('Blob 分片目录异常')
      }
      await repair_loose_file(target, blob_id, size, source)
    } finally {
      release()
    }
  }

  async exists(blob_id: string): Promise<boolean> {
    return (await this.resolve_path(blob_id)) !== null
  }

  async ensure_write_root(purpose: string): Promise<string> {
    const root = this.write_root(purpose)
    if (this.has_custom_location(purpose)) {
      let stat
      try {
        stat = await fsp.stat(root)
      } catch {
        throw new Error(`blob location 不可用: purpose=${purpose}, root=${root}`)
      }
      if (!stat.isDirectory()) throw new Error(`blob location 不是目录: purpose=${purpose}, root=${root}`)
    } else {
      await fsp.mkdir(root, { recursive: true })
      this.storageLock?.lockRoot(this.config.blob_storage_path, 'blob-base')
    }
    this.storageLock?.lockRoot(root, purpose)
    return root
  }

  /**
   * Content-address bytes into the requested purpose root. An existing target
   * file is reused; a content-id that exists only in another location still
   * gets a copy in the explicitly requested target.
   */
  async write_bytes(
    bytes: Uint8Array,
    metadata: Pick<BlobMeta, 'mime' | 'width' | 'height'>,
    purpose: string = SOURCE_PURPOSE,
  ): Promise<BlobMeta> {
    assert_valid_purpose(purpose)
    const root = await this.ensure_write_root(purpose)
    const id = await sha256_buffer(bytes)
    const target = this.path_for_blob(root, id)
    const release = this.pin(id)
    const staged = path.join(path.dirname(target), `.upload-${randomUUID()}.tmp`)
    try {
      await fsp.mkdir(path.dirname(target), { recursive: true })
      await fsp.writeFile(staged, bytes, { flag: 'wx' })
      await publish_staged_path(staged, target, id, bytes.byteLength)
    } finally {
      await fsp.rm(staged, { force: true }).catch(() => undefined)
      release()
    }
    return {
      id,
      size: bytes.byteLength,
      mime: metadata.mime,
      width: metadata.width,
      height: metadata.height,
    }
  }

  /**
   * Publish a staged upload whose SHA-256 was computed while its bytes were
   * received. Prefer a hard link so no second copy is needed when the temp
   * volume and destination share a filesystem; otherwise stream-copy the file.
   */
  async write_staged_file(
    source_path: string,
    id: string,
    metadata: Pick<BlobMeta, 'mime' | 'width' | 'height'>,
    purpose: string = SOURCE_PURPOSE,
    expected_size?: number,
  ): Promise<BlobMeta> {
    assert_valid_purpose(purpose)
    if (!is_blob_id(id)) throw new Error(`非法 blob id: ${id}`)
    const stat = await fsp.stat(source_path)
    if (!stat.isFile()) throw new Error(`上传临时文件不是普通文件: ${source_path}`)
    if (stat.size === 0) throw new Error('不能上传空文件')
    if (expected_size !== undefined && stat.size !== expected_size) {
      throw new Error(`上传临时文件大小不一致: expected=${expected_size}, actual=${stat.size}`)
    }

    const root = await this.ensure_write_root(purpose)
    const target = this.path_for_blob(root, id)
    const release = this.pin(id)
    try {
      await fsp.mkdir(path.dirname(target), { recursive: true })
      try {
        await fsp.link(source_path, target)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EEXIST') {
          await reuse_or_repair(target, id, stat.size, source_path)
        } else if (is_link_fallback_code(code)) {
          const staged = path.join(path.dirname(target), `.upload-${randomUUID()}.tmp`)
          try {
            await fsp.copyFile(source_path, staged, fs.constants.COPYFILE_EXCL)
            await publish_staged_path(staged, target, id, stat.size)
          } finally {
            await fsp.rm(staged, { force: true }).catch(() => undefined)
          }
        } else {
          throw error
        }
      }
    } finally {
      release()
    }
    return {
      id,
      size: stat.size,
      mime: metadata.mime,
      width: metadata.width,
      height: metadata.height,
    }
  }
}

function is_link_fallback_code(code: string | undefined): boolean {
  return code === 'EXDEV'
    || code === 'EPERM'
    || code === 'EACCES'
    || code === 'ENOTSUP'
    || code === 'EOPNOTSUPP'
}

async function reuse_or_repair(target: string, id: string, size: number, source: string): Promise<void> {
  try {
    await verify_loose_file(target, id, size)
  } catch (error) {
    if (!(error instanceof LooseIntegrityError) && (error as NodeJS.ErrnoException).code !== 'EACCES') throw error
    await repair_loose_file(target, id, size, source)
  }
}

/**
 * Make a fully written temp file visible under its content-addressed name
 * without ever exposing a partially written target. Hard-link publication is
 * atomic on filesystems that support it; rename is the fallback for filesystems
 * where hard links are unavailable.
 */
async function publish_staged_path(staged: string, target: string, id: string, size: number): Promise<void> {
  try {
    await fsp.link(staged, target)
    return
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') {
      return reuse_or_repair(target, id, size, staged)
    }
    if (!is_link_fallback_code(code)) throw error
  }

  try {
    await fsp.rename(staged, target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST' || code === 'EPERM') return reuse_or_repair(target, id, size, staged)
    throw error
  }
}

export function create_blob_store(config: BlobStorageConfig): BlobStore {
  return new BlobStore(config)
}

export function is_path_inside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
  )
}

/**
 * While an archive import builds a staging storage directory, blob roots that
 * live inside the target storage directory must point at the staging copy.
 * Outside roots are already on their final filesystem paths and stay there.
 */
export function rebase_blob_storage_for_staging(
  config: BlobStorageConfig,
  storage_path: string,
  staging_path: string,
): BlobStorageConfig {
  const rebase = (root: string): string => {
    if (!is_path_inside(storage_path, root)) return root
    return path.join(staging_path, path.relative(path.resolve(storage_path), path.resolve(root)))
  }
  const blob_storage_path = rebase(config.blob_storage_path)
  const blob_storage_locations = Object.fromEntries(
    Object.entries(config.blob_storage_locations).map(([purpose, root]) => [purpose, rebase(root)]),
  )
  return { blob_storage_path, blob_storage_locations }
}
