import fs from 'node:fs'

import { PACK_FILE_BYTES } from '../../shared/blob-pack'

/** Stable metadata signature used only to report file identity in the lightweight inventory. */
export function signature_of(info: fs.BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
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
