import { DEFAULT_BLOB_GC, parseBlobGcOptions, type CleanupDays } from '../../shared/blob-gc'
import { with_v3_transaction, type V3Database } from '../db'

export function gcPolicy(db: V3Database) {
  const rows = db.prepare(`SELECT i.id, i.attributes -> '$.blob_gc' AS options FROM items t
    JOIN item_tags it ON it.tag_id=t.id JOIN items i ON i.id=it.item_id
    WHERE t.role='tag' AND t.name_key='sys/repository_options'
      AND i.role='entity' AND i.kind='repository-options' LIMIT 2`).all()
  if (rows.length !== 1) return { id: null, policy: DEFAULT_BLOB_GC }
  return { id: Number(rows[0].id), policy: parseBlobGcOptions(JSON.parse(String(rows[0].options))) }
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
