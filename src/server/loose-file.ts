import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { sha256_stream } from './blobs'

export class LooseIntegrityError extends Error {}

function signature(info: fs.BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

/** Ordinary reads probe the handle, length and identity. Do not read a
 * multi-GB payload for a HEAD or range request. A changed signature requires
 * verification, and publication/deduplication always passes no cache. */
export async function verify_loose_file(
  target: string,
  id: string,
  expected_size?: number,
  verified?: Map<string, string>,
): Promise<string> {
  const info = await fsp.lstat(target, { bigint: true })
  if (!info.isFile()) throw new Error('Blob 分片不是普通文件')
  if (expected_size !== undefined && Number(info.size) !== expected_size) {
    throw new LooseIntegrityError(`Blob 大小不一致: expected=${expected_size}, actual=${info.size}`)
  }
  const file = await fsp.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const before = signature(info)
    if (signature(await file.stat({ bigint: true })) !== before) throw new Error('打开期间 Blob 文件已变化')
    const previous = verified?.get(target)
    if (previous === before) return before
    if (!verified || previous !== undefined) {
      const hash = await sha256_stream(file.createReadStream({ autoClose: false }))
      if (signature(await fsp.lstat(target, { bigint: true })) !== before) {
        throw new Error('校验期间 Blob 文件已变化')
      }
      if (hash !== id) throw new LooseIntegrityError('文件的 SHA-256 与 Blob ID 不一致')
    }
    if (verified !== undefined) {
      if (verified.size >= 4096) verified.delete(verified.keys().next().value!)
      verified.set(target, before)
    }
    return before
  } finally {
    await file.close()
  }
}

/** A stream may be requested after open() returns. Don't serve a replacement
 * inode or silently treat an early EOF as a successful range. */
export function loose_range(target: string, verified: string, start: number, end: number): Readable {
  async function* read() {
    const file = await fsp.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      if (signature(await file.stat({ bigint: true })) !== verified) throw new Error('读取前 Blob 文件已变化')
      let remaining = end - start + 1
      for await (const chunk of file.createReadStream({ start, end, autoClose: false })) {
        remaining -= chunk.byteLength
        yield chunk
      }
      if (remaining !== 0) throw new Error('Blob 独立文件读取长度不足')
    } finally {
      await file.close()
    }
  }
  return Readable.from(read(), { objectMode: false })
}

async function sync_directory(directory: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await fsp.open(directory, 'r')
  try {
    await handle.sync()
  } catch (error) {
    // Not all volumes support fsync on directories. Never hide I/O failures.
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EINVAL' && code !== 'ENOTSUP') throw error
  } finally {
    await handle.close()
  }
}

/** Never truncate a damaged inode: it may still have readers or external
 * hard links. Verify an independent sibling before and after publication. */
export async function repair_loose_file(
  target: string,
  id: string,
  size: number,
  source: Uint8Array | string,
): Promise<void> {
  const directory = path.dirname(target)
  const staged = path.join(directory, `.repair-${randomUUID()}.tmp`)
  try {
    if (typeof source === 'string') {
      await fsp.copyFile(source, staged, fs.constants.COPYFILE_EXCL)
    } else {
      await fsp.writeFile(staged, source, { flag: 'wx' })
    }
    const file = await fsp.open(staged, 'r')
    try { await file.sync() } finally { await file.close() }
    await verify_loose_file(staged, id, size)
    await fsp.rename(staged, target)
    await sync_directory(directory)
    await verify_loose_file(target, id, size)
  } finally {
    await fsp.rm(staged, { force: true }).catch(() => undefined)
  }
}
