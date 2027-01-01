import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { check_v3_database, initialize_v3_database } from '../../../src/server/db'
import { gcPolicy } from '../../../src/server/gc/policy'
import { bytesToUuid, uuidToBytes } from '../../../src/server/item-identity'
import { PACK_MOVE_SQL } from '../../../src/server/pack/move-schema'
import { V8_SCHEMA_SQL } from '../../../src/server/schema'

let db: DatabaseSync
beforeEach(() => { db = new DatabaseSync(':memory:') })
afterEach(() => db.close())

function seedV8() {
  db.exec(V8_SCHEMA_SQL.replace(PACK_MOVE_SQL, ''))
  db.exec(`
    PRAGMA user_version = 8;
    INSERT INTO items(id, role, title, name_key, attributes, create_date, update_date) VALUES
      (11, 'tag', 'sys/document/root', 'sys/document/root', '{"reference_count":0}', 1, 2),
      (12, 'tag', 'sys/repository_options', 'sys/repository_options', '{"reference_count":0}', 1, 2);
    INSERT INTO items(id, role, kind, title, attributes, create_date, update_date) VALUES
      (10, 'dir', NULL, 'root', '{}', 1, 2),
      (20, 'entity', 'repository-options', 'options', '{"blob_gc":{"auto_cleanup_days":7,"policy_changed_at":1}}', 1, 2);
    INSERT INTO items(id, role, title, attributes, parent_id, order_index, create_date, update_date)
      VALUES (42, 'doc', 'notes', '{}', 10, 0, 1, 2);
    INSERT INTO item_tags VALUES (10, 11, 0), (20, 12, 0);
    INSERT INTO item_texts VALUES (42, 'searchable', 'rev');
    INSERT INTO blob_references VALUES ('hash', 42, 'document');
  `)
}

test('v8 rebuild preserves ids, triggers, FTS and references and initializes system aliases and Pack tables', () => {
  seedV8()
  const objects = () => db.prepare(`SELECT name FROM sqlite_schema
    WHERE tbl_name = 'items' AND type IN ('trigger', 'index') AND sql IS NOT NULL`).all().map(row => row.name)
  const old = objects()
  initialize_v3_database(db)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(9)
  expect(objects()).toEqual(expect.arrayContaining(old))
  expect(db.prepare('SELECT * FROM blob_pack_pending_moves').all()).toEqual([])
  expect(db.prepare('SELECT id, alias FROM items WHERE alias IS NOT NULL ORDER BY id').all()).toEqual([
    { id: 10, alias: 'sys/document/root' }, { id: 20, alias: 'sys/repository/options' },
  ])
  expect(gcPolicy(db)).toEqual({ id: 20, policy: { auto_cleanup_days: 7, policy_changed_at: 1 } })
  expect(db.prepare('SELECT * FROM item_texts').get()).toEqual({ item_id: 42, content: 'searchable', revision: 'rev' })
  expect(db.prepare('SELECT item_id FROM blob_uses').get()).toEqual({ item_id: 42 })
  expect(db.prepare("SELECT rowid FROM item_fts WHERE item_fts MATCH 'searchable'").get()).toEqual({ rowid: 42 })
  expect(db.prepare('SELECT attributes FROM items WHERE id = 11').get()?.attributes).toBe('{"reference_count":1}')
  const ids = () => db.prepare('SELECT id, global_id FROM items ORDER BY id').all()
  const before = ids()
  expect(new Set(before.map(row => bytesToUuid(row.global_id as Uint8Array))).size).toBe(5)
  initialize_v3_database(db)
  expect(ids()).toEqual(before)
  db.exec("UPDATE items SET title = 'renamed' WHERE id = 42")
  expect(db.prepare("SELECT rowid FROM item_fts WHERE item_fts MATCH 'renamed'").get()?.rowid).toBe(42)
  db.exec('DELETE FROM items WHERE id = 42')
  expect(db.prepare('SELECT * FROM item_texts').get()).toBeUndefined()
  expect(db.prepare('SELECT * FROM blob_references').get()).toBeUndefined()
  const inserted = db.prepare(`INSERT INTO items(role, kind, title, attributes, create_date, update_date)
    VALUES ('entity','test','next','{}',1,1)`).run()
  expect(inserted.lastInsertRowid).toBe(43)
  expect(check_v3_database(db)).toEqual({ integrity: ['ok'], foreign_key_violations: [] })
})

test('failed v8 rebuild rolls back the table, indexes, data, Pack objects and version', () => {
  seedV8()
  db.exec('PRAGMA foreign_keys = OFF; INSERT INTO item_tags VALUES (999, 12, 0)')
  expect(() => initialize_v3_database(db)).toThrow('完整性检查失败')
  expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(8)
  expect(db.prepare('PRAGMA table_info(items)').all().map(row => row.name)).not.toContain('global_id')
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'blob_pack_pending_moves'").get()).toBeUndefined()
  expect(db.prepare('SELECT title FROM items WHERE id = 42').get()?.title).toBe('notes')
  db.exec('DELETE FROM item_tags WHERE item_id = 999')
  initialize_v3_database(db)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(9)
})

test('v8 does not bind ambiguous legacy options or enable their GC policy', () => {
  seedV8()
  db.exec(`INSERT INTO items(id, role, kind, title, attributes, create_date, update_date)
    VALUES (21, 'entity', 'repository-options', 'other', '{}', 1, 1);
    INSERT INTO item_tags VALUES (21, 12, 0)`)
  initialize_v3_database(db)
  expect(db.prepare("SELECT id FROM items WHERE alias = 'sys/repository/options'").get()).toBeUndefined()
  expect(gcPolicy(db).id).toBeNull()
})

test('raw SQL gets unique immutable 16-byte UUID v4 values; malformed identities fail closed', () => {
  initialize_v3_database(db)
  const uuid = randomUUID()
  expect(bytesToUuid(uuidToBytes(uuid.toUpperCase()))).toBe(uuid)
  expect(() => uuidToBytes('00000000-0000-0000-0000-000000000000')).toThrow()
  expect(() => bytesToUuid(Buffer.alloc(16))).toThrow()
  db.exec(`INSERT INTO items(role, kind, title, attributes, create_date, update_date)
    VALUES ('entity','test','a','{}',1,1), ('entity','test','b','{}',1,1)`)
  const rows = db.prepare('SELECT global_id, alias FROM items').all()
  expect(rows[0].alias).toBeNull()
  expect(rows[0].global_id).not.toEqual(rows[1].global_id)
  expect(() => db.exec('UPDATE items SET global_id = mr_uuid_v4()')).toThrow('immutable')
  const insert = db.prepare(`INSERT INTO items(global_id, role, kind, title, attributes, create_date, update_date)
    VALUES (?, 'entity', 'test', 'c', '{}', 1, 1)`)
  for (const value of [null, Buffer.alloc(15), Buffer.alloc(16), rows[0].global_id]) {
    expect(() => insert.run(value)).toThrow()
  }
  for (const alias of ['Upper', 'a//b', 'a/', 'sys/other', 'sys/document/root', 'a\0b']) {
    expect(() => db.prepare('UPDATE items SET alias = ? WHERE id = 1').run(alias)).toThrow()
  }
})
