import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import {
  check_v3_database,
  initialize_v3_database,
  open_v3_database,
} from '../../../src/server/db'
import { V8_SCHEMA_SQL, V3_SCHEMA_VERSION } from '../../../src/server/schema'
import { PACK_SCHEMA_SQL } from '../../../src/server/pack/schema'
import { BLOB_INTEGRITY_SCHEMA_SQL } from '../../../src/server/blob-integrity-schema'
import { V3Repository } from '../../../src/server/repo/repository'
import { V1_SCHEMA_SQL } from './v1-schema-fixture'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmpdir: string
let db_path: string

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-migration-'))
  db_path = path.join(tmpdir, 'myrepository.db')
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function seed_v1(): void {
  const db = new DatabaseSync(db_path)
  db.exec(V1_SCHEMA_SQL)
  db.exec(`
    INSERT INTO items
      (id, role, kind, title, attributes, parent_id, order_index, blob_id, release_date, create_date, update_date)
    VALUES (1, 'entity', 'manga', 'Root', '{}', NULL, NULL, NULL, NULL, 100, 100)
  `)
  const listing = JSON.stringify({
    desc: true,
    sort_by: 'id',
    value_table: {
      1: { input: [{ value: 1, label: 'type/manga', color: '#fff' }], logic: 'and', invert: false },
    },
    client_filter_rules: [{
      id: 1,
      type: 'has_tag',
      init_value: { input: [{ value: 2, label: 'content/a' }], logic: 'and', invert: false },
    }],
  })
  const steps = JSON.stringify([{
    id: 1,
    kind: 'append',
    tag: { id: 2, name: 'content/a', attributes: {} },
  }])
  db.prepare('UPDATE items SET attributes = ? WHERE id = 1').run(JSON.stringify({ listing, steps }))
  const blob_id = 'a'.repeat(64)
  db.prepare('INSERT INTO blobs (id, size, mime, width, height, create_date) VALUES (?, ?, ?, ?, ?, ?)')
    .run(blob_id, 1, 'image/png', 1, 1, 100)
  db.prepare(`INSERT INTO items
    (id, role, kind, title, attributes, parent_id, order_index, blob_id, release_date, create_date, update_date)
    VALUES (2, 'image', NULL, 'page', '{}', 1, 0, ?, NULL, 100, 100)`).run(blob_id)
  db.exec(`
    INSERT INTO tags (id, name, name_key, attributes) VALUES
      (1, 'type/manga', 'type/manga', '{"tag_color":"red"}'),
      (2, 'content/a', 'content/a', '{}');
    INSERT INTO item_tags (item_id, tag_id, position) VALUES
      (1, 1, 0),
      (2, 1, 0),
      (2, 2, 1);
    PRAGMA user_version = 1;
  `)
  db.close()
}

function open_migrated(): DatabaseSync {
  const db = open_v3_database(db_path)
  initialize_v3_database(db)
  return db
}

describe('v1 → v2 Tag Item schema migration', () => {
  test('migrates tag ids, references, attributes and reference_count transactionally', () => {
    seed_v1()
    const db = open_migrated()
    try {
      expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
        .toBe(V3_SCHEMA_VERSION)
      expect((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tags'").all()))
        .toEqual([])
      expect(db.prepare('SELECT registered_count, registered_bytes, file_count FROM blob_stats WHERE id = 1').get())
        .toEqual({ registered_count: 1, registered_bytes: 1, file_count: 0 })

      const items = db.prepare('SELECT id, role, title, name_key, attributes FROM items ORDER BY id').all() as Array<
        Record<string, any>
      >
      expect(items.map(row => [Number(row.id), row.role, row.title, row.name_key])).toEqual([
        [1, 'entity', 'Root', null],
        [2, 'image', 'page', null],
        [3, 'tag', 'type/manga', 'type/manga'],
        [4, 'tag', 'content/a', 'content/a'],
      ])
      expect(JSON.parse(items[2]!.attributes)).toEqual({
        tag_color: 'red', reference_count: 2,
      })
      expect(JSON.parse(items[3]!.attributes)).toEqual({ reference_count: 1 })
      expect(items[2]!.name_key).toBe('type/manga')
      expect(items[3]!.name_key).toBe('content/a')

      const links = db.prepare('SELECT item_id, tag_id, position FROM item_tags ORDER BY item_id, position').all() as Array<Record<string, any>>
      expect(links.map(row => [Number(row.item_id), Number(row.tag_id), Number(row.position)])).toEqual([
        [1, 3, 0],
        [2, 3, 0],
        [2, 4, 1],
      ])

      const root_attrs = JSON.parse(items[0]!.attributes) as Record<string, any>
      const listing = JSON.parse(root_attrs.listing) as any
      expect(listing.value_table[1].input[0].value).toBe(3)
      expect(listing.client_filter_rules[0].init_value.input[0].value).toBe(4)
      expect(JSON.parse(root_attrs.steps)).toEqual([{
        id: 1,
        kind: 'append',
        tag: { id: 4, title: 'content/a', attributes: {} },
      }])

      const check = check_v3_database(db)
      expect(check.foreign_key_violations).toEqual([])
      expect(check.integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })

  test('does not let an unresolved old TagID alias a freshly allocated Tag Item id', () => {
    const alias_path = path.join(tmpdir, 'alias.db')
    const seed = new DatabaseSync(alias_path)
    seed.exec(V1_SCHEMA_SQL)
    seed.exec(`
      INSERT INTO items
        (id, role, kind, title, attributes, parent_id, order_index, blob_id, release_date, create_date, update_date)
      VALUES (1, 'entity', 'manga', 'Root', '{}', NULL, NULL, NULL, NULL, 100, 100);
    `)
    const listing = JSON.stringify({
      desc: true,
      sort_by: 'id',
      value_table: {
        1: { input: [
          { value: 2, label: 'ghost' },
          { value: 100, label: 'type/manga' },
        ], logic: 'and', invert: false },
      },
    })
    const steps = JSON.stringify([{
      id: 1,
      kind: 'append',
      tag: { id: 2, name: 'ghost', attributes: {} },
    }])
    seed.prepare('UPDATE items SET attributes = ? WHERE id = 1').run(JSON.stringify({ listing, steps }))
    seed.exec(`
      INSERT INTO tags (id, name, name_key, attributes) VALUES
        (100, 'type/manga', 'type/manga', '{}'),
        (101, 'unused', 'unused', '{}');
      INSERT INTO item_tags (item_id, tag_id, position) VALUES (1, 100, 0);
      PRAGMA user_version = 1;
    `)
    seed.close()

    const db = open_v3_database(alias_path)
    initialize_v3_database(db)
    try {
      const tags = db.prepare(
        `SELECT id, title FROM items WHERE role = 'tag' ORDER BY id`,
      ).all() as Array<{ id: number; title: string }>
      expect(tags.map(tag => [Number(tag.id), tag.title])).toEqual([
        [3, 'type/manga'], [4, 'unused'],
      ])
      expect(db.prepare('SELECT id FROM items WHERE id = 2').get()).toBeUndefined()
      const attrs = JSON.parse((db.prepare('SELECT attributes FROM items WHERE id = 1').get() as {
        attributes: string
      }).attributes) as Record<string, any>
      const rewritten_listing = JSON.parse(attrs.listing) as any
      expect(rewritten_listing.value_table[1].input.map((row: any) => row.value)).toEqual([2, 3])
      expect(JSON.parse(attrs.steps)[0].tag.id).toBe(2)
      expect(check_v3_database(db).integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })

  test('reopening a migrated database is idempotent and tag lookups work', async () => {
    const db = open_migrated()
    try {
      expect(Number((db.prepare('SELECT count(*) AS count FROM items').get() as any).count)).toBe(4)
      const repo = new V3Repository(db, tmpdir, test_blob_storage(tmpdir), create_test_image_service())
      const tag = await repo.get_tag_by_name('TYPE/MANGA')
      expect(tag?.id).toBe(3)
      expect(tag?.role).toBe('tag')
      expect(tag?.attributes.reference_count).toBe(2)
      expect(await repo.get_tag(tag!.id)).toMatchObject({ title: 'type/manga' })
    } finally {
      db.close()
    }
  })
})

test('v5 databases gain the partial kind index', () => {
  const db_file = path.join(tmpdir, 'kind-index.db')
  const db = open_v3_database(db_file)
  try {
    db.exec(V8_SCHEMA_SQL)
    db.exec('DROP INDEX items_kind')
    db.exec('PRAGMA user_version = 5')

    initialize_v3_database(db)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(V3_SCHEMA_VERSION)
    expect(db.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name = 'items_kind'",
    ).get()).toEqual({
      name: 'items_kind',
      sql: 'CREATE INDEX items_kind ON items(kind) WHERE kind IS NOT NULL',
    })
  } finally {
    db.close()
  }
})

test('v6 databases gain Pack tables, preferences and reusable-segment GC metadata without touching Blobs', () => {
  const db_file = path.join(tmpdir, 'pack-migration.db')
  const db = open_v3_database(db_file)
  try {
    db.exec(V8_SCHEMA_SQL.replace(PACK_SCHEMA_SQL, ''))
    db.exec('PRAGMA user_version = 6')
    const id = 'd'.repeat(64)
    db.prepare(`INSERT INTO blobs(id,size,mime,width,height,create_date)
      VALUES (?, 9, 'text/plain', NULL, NULL, 1)`).run(id)
    db.prepare(`INSERT INTO items(id,role,title,attributes,blob_id,create_date,update_date)
      VALUES (1,'file','legacy','{}',?,0,0)`).run(id)
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_packs'").get())
      .toBeUndefined()

    initialize_v3_database(db)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(V3_SCHEMA_VERSION)
    expect(db.prepare('SELECT 1 FROM blob_packs LIMIT 1').all()).toEqual([])
    expect(db.prepare('SELECT 1 FROM blob_pack_available_segments LIMIT 1').all()).toEqual([])
    expect(db.prepare('SELECT 1 FROM preferences LIMIT 1').all()).toEqual([])
    expect(db.prepare('SELECT blob_id FROM items WHERE id=1').get()).toEqual({ blob_id: id })
    expect(check_v3_database(db).foreign_key_violations).toEqual([])
  } finally {
    db.close()
  }
})

test('v7 databases gain the silent Blob corruption incident table while preserving data', () => {
  const db_file = path.join(tmpdir, 'integrity-migration.db')
  const db = open_v3_database(db_file)
  try {
    db.exec(V8_SCHEMA_SQL.replace(BLOB_INTEGRITY_SCHEMA_SQL, ''))
    db.exec('PRAGMA user_version = 7')
    const id = 'e'.repeat(64)
    db.prepare(`INSERT INTO blobs(id,size,mime,width,height,create_date)
      VALUES (?, 9, 'text/plain', NULL, NULL, 1)`).run(id)
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_integrity_incidents'").get())
      .toBeUndefined()

    initialize_v3_database(db)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(V3_SCHEMA_VERSION)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='blob_integrity_incidents'").get())
      .toEqual({ name: 'blob_integrity_incidents' })
    expect(db.prepare('SELECT id FROM blobs WHERE id=?').get(id)).toEqual({ id })
    db.prepare(`INSERT INTO blob_integrity_incidents(
      detected_at, kind, source, pack_id, blob_id, message
    ) VALUES (1, 'payload-hash', 'verify', 'pack', ?, 'mismatch')`).run(id)
    expect(db.prepare('SELECT count(*) AS n FROM blob_integrity_incidents').get()).toEqual({ n: 1 })
  } finally {
    db.close()
  }
})
