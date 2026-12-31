import fs from 'node:fs'

/** Stable metadata signature used only to report file identity in the lightweight inventory. */
export function signature_of(info: fs.BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}
