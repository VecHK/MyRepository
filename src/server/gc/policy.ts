import { DEFAULT_BLOB_GC, parseBlobGcOptions, type CleanupDays } from '../../shared/blob-gc'
import { with_v3_transaction, type V3Database } from '../db'
import { repositoryOptions } from '../item-identity'

export function gcPolicy(db: V3Database) {
  const item = repositoryOptions(db)
  if (item === null) return { id: null, policy: DEFAULT_BLOB_GC }
  const id = Number(item.id)
  const row = db.prepare(`SELECT attributes -> '$.blob_gc' AS options FROM items WHERE id = ?`).get(id)
  return { id, policy: parseBlobGcOptions(JSON.parse(String(row?.options ?? null))) }
}

export function setGcPolicy(db: V3Database, days: CleanupDays) {
  return with_v3_transaction(db, () => {
    const { id, policy } = gcPolicy(db)
    if (id === null) throw new Error('仓库选项尚未初始化或存在多个配置项')
    if (policy.auto_cleanup_days === days) return policy
    const now = Date.now()
    const next = { auto_cleanup_days: days, policy_changed_at: now }
    db.prepare(`UPDATE items SET attributes=json_set(attributes, '$.blob_gc', json(?)), update_date=? WHERE id=?`)
      .run(JSON.stringify(next), now, id)
    return next
  })
}
