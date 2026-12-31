import {
  DEFAULT_PACK_THRESHOLD_MIB,
  isPackThresholdMiB,
  type PackThresholdMiB,
} from '../../shared/blob-pack'
import type { V3Database } from '../db'
import { with_v3_transaction } from '../db'

const PACK_THRESHOLD_KEY = 'blob_pack.threshold_mib'

export function getPackThresholdMiB(db: V3Database): PackThresholdMiB {
  const row = db.prepare('SELECT value FROM preferences WHERE key = ?').get(PACK_THRESHOLD_KEY) as
    { value?: string } | undefined
  if (row?.value === undefined) return DEFAULT_PACK_THRESHOLD_MIB
  const parsed = Number(row.value)
  return isPackThresholdMiB(parsed) ? parsed : DEFAULT_PACK_THRESHOLD_MIB
}

export function getPackThresholdBytes(db: V3Database): number {
  return getPackThresholdMiB(db) * 1024 * 1024
}

export function setPackThresholdMiB(db: V3Database, value: PackThresholdMiB): PackThresholdMiB {
  if (!isPackThresholdMiB(value)) {
    throw new Error('Pack 阈值只能是 16、32、64、128 或 256 MiB')
  }
  with_v3_transaction(db, () => {
    db.prepare(`INSERT INTO preferences(key, value) VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(PACK_THRESHOLD_KEY, String(value))
  })
  return value
}
