import fs from 'node:fs'
import fsp from 'node:fs/promises'

import { PACK_FILE_BYTES } from '../../shared/blob-pack'

/** Stable metadata signature used only to report file identity in the lightweight inventory. */
export function signature_of(info: fs.BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

/**
 * A Pack location is only readable when it is a complete 512MiB regular file
 * that the process can open for reading. Used by both the read/dedup path and
 * GC's "do not delete the last readable copy" guard so they agree on health.
 */
export async function pack_file_readable(file_path: string): Promise<boolean> {
  try {
    const info = await fsp.stat(file_path)
    if (!info.isFile() || info.size !== PACK_FILE_BYTES) return false
    await fsp.access(file_path, fs.constants.R_OK)
    return true
  } catch {
    return false
  }
}

export function pack_file_readable_sync(file_path: string): boolean {
  try {
    const info = fs.statSync(file_path)
    if (!info.isFile() || info.size !== PACK_FILE_BYTES) return false
    fs.accessSync(file_path, fs.constants.R_OK)
    return true
  } catch {
    return false
  }
}
