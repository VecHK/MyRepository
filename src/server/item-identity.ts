import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { ITEM_ALIAS_PATTERN, REPOSITORY_OPTIONS_ALIAS } from '../shared/item'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function uuidToBytes(uuid: string): Buffer {
  if (typeof uuid !== 'string' || !UUID_V4.test(uuid)) throw new Error('global_id 必须是 UUID v4')
  return Buffer.from(uuid.replaceAll('-', ''), 'hex')
}

export function bytesToUuid(bytes: Uint8Array): string {
  if (bytes.byteLength !== 16 || bytes[6] >> 4 !== 4 || bytes[8] >> 6 !== 2) {
    throw new Error('global_id 必须是 16 字节 UUID v4')
  }
  const hex = Buffer.from(bytes).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function registerItemIdentity(db: DatabaseSync): void {
  // Non-deterministic: multi-row INSERT ... SELECT must allocate one UUID per row.
  db.function('mr_uuid_v4', () => uuidToBytes(randomUUID()))
}

export function validateAlias(alias: string, allowSystem = false): string {
  const normalized = typeof alias === 'string' ? alias.trim().toLowerCase() : ''
  if (!ITEM_ALIAS_PATTERN.test(normalized)) throw new Error('alias 格式非法')
  if (!allowSystem && normalized.startsWith('sys/')) throw new Error('sys/ 为系统保留 alias')
  return normalized
}

// Legacy clients locate the singleton by tag. Never pick a winner among
// multiple options items: the client must finish merging them first.
export function repositoryOptions(db: DatabaseSync) {
  const bound = db.prepare('SELECT id, alias FROM items WHERE alias = ?').get(REPOSITORY_OPTIONS_ALIAS)
  if (bound) return bound
  const rows = db.prepare(`
    SELECT i.id, i.alias FROM items t
    JOIN item_tags it ON it.tag_id = t.id JOIN items i ON i.id = it.item_id
    WHERE t.role = 'tag' AND t.name_key = 'sys/repository_options'
      AND i.role = 'entity' AND i.kind = 'repository-options' LIMIT 2
  `).all()
  return rows.length === 1 ? rows[0] : null
}

/** Must run inside the transaction that created or selected the singleton. */
export function bindRepositoryOptionsAlias(db: DatabaseSync, expectedId?: number): void {
  const item = repositoryOptions(db)
  if (!item || (expectedId !== undefined && expectedId !== item.id)) {
    if (expectedId !== undefined) throw new Error('仓库选项未初始化、存在多个配置项或绑定不匹配')
    return
  }
  if (item.alias === null) {
    db.prepare('UPDATE items SET alias = ? WHERE id = ?').run(REPOSITORY_OPTIONS_ALIAS, item.id)
  } else if (expectedId !== undefined && item.alias !== REPOSITORY_OPTIONS_ALIAS) {
    throw new Error('仓库选项已设置其他 alias')
  }
}
