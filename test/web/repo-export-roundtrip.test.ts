import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { import_repo_archive } from '../../src/server/archive/import-repo'
import { bytesToUuid } from '../../src/server/item-identity'
import { open_v3_storage } from '../../src/server/storage'
import { itemID, tagID } from '../../src/shared/item'
import type { Tag } from '../../src/shared/tag'
import { build_repo_export_structure, collect_export_tree } from '../../src/web/views/Library/shared/repo-export'
import { create_tar } from '../../src/web/views/Library/shared/tar'
import { test_blob_storage } from '../server/v3/blob-storage-fixture'
import { makeItemView } from './item-view-fixtures'

let tmp: string
beforeEach(async () => { tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'archive-roundtrip-')) })
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }) })

const payload = 'attachment only'
const hash = createHash('sha256').update(payload).digest('hex')

async function fixture() {
  const tag = {
    ...makeItemView(), role: 'tag', kind: null, id: tagID(3), global_id: randomUUID(),
    alias: 'tags/demo', title: 'demo', attributes: { reference_count: 0 },
  } as Tag
  const root = makeItemView({
    id: itemID(1), global_id: randomUUID(), alias: 'library/book', children: [itemID(2)],
    attributes: { text: `see /blobs/$blob_${hash}`, steps: [{ tag: { id: 3, title: 'demo' } }] },
  })
  const child = makeItemView({
    id: itemID(2), global_id: randomUUID(), alias: null, parent_id: root.id, tags: [tag.id],
  })
  const tree = await collect_export_tree(root, async () => [child], [tag])
  const structure = build_repo_export_structure({
    root, items: tree.items, tags: [tag], exported_at: new Date().toISOString(),
  })
  const storage_path = path.join(tmp, 'storage')
  async function run(bytes = payload) {
    const archive_path = path.join(tmp, 'export.repo.tar')
    const entries = [
      { name: 'structure.json', data: new Blob([JSON.stringify(structure)]) },
      ...tree.files.map(file => ({ name: `file_pool/${file.file_id}`, data: new Blob([bytes]) })),
    ]
    const tar = create_tar(entries.map(entry => ({ ...entry, birth_time: 1, mtime: 1 })))
    await fs.writeFile(archive_path, new Uint8Array(await tar.arrayBuffer()))
    return import_repo_archive({ archive_path, storage_path, blob_storage: test_blob_storage(storage_path) })
  }
  return { run, storage_path, structure }
}

test('v3 round-trip preserves identities, remaps historical IDs and keeps the target tag identity', async () => {
  const { run, storage_path, structure } = await fixture()
  const report = await run()
  expect(report.unreferenced_files).toEqual([])
  const db = open_v3_storage(storage_path)
  try {
    const rows = db.prepare('SELECT global_id, alias FROM items ORDER BY id').all()
    expect(rows.map(row => [bytesToUuid(row.global_id as Uint8Array), row.alias]))
      .toEqual([...structure.items, ...structure.tags].map(item => [item.global_id, item.alias]))
    expect(db.prepare('SELECT item_id FROM blob_references WHERE blob_id=?').get(hash)).toEqual({ item_id: 1 })
    db.exec(`DELETE FROM item_tags; DELETE FROM items WHERE id=2; DELETE FROM items WHERE id=1;
      INSERT INTO items (id, role, kind, title, attributes, create_date, update_date)
      VALUES (80, 'entity', 'manga', 'gone', '{}', 1, 1); DELETE FROM items WHERE id=80`)
  } finally { db.close() }

  const targetTag = { ...structure.tags[0] }
  Object.assign(structure.tags[0], { source_id: 6, global_id: randomUUID(), alias: 'other/tag' })
  structure.items[0].attributes.steps = [{ tag: { id: 6, title: 'demo' } }]
  const appended = await run()
  expect(appended.root_item_id).toBeGreaterThan(80)
  expect(appended.new_tag_count).toBe(0)
  const reopened = open_v3_storage(storage_path)
  try {
    const tag = reopened.prepare("SELECT id, global_id, alias FROM items WHERE role='tag'").get()!
    expect(bytesToUuid(tag.global_id as Uint8Array)).toBe(targetTag.global_id)
    expect(tag.alias).toBe(targetTag.alias)
    const row = reopened.prepare('SELECT attributes FROM items WHERE id=?').get(appended.root_item_id)!
    expect(JSON.parse(String(row.attributes)).steps[0].tag.id).toBe(tag.id)
    const child = reopened.prepare(`SELECT id, tag_id FROM items JOIN item_tags ON item_id=id
      WHERE parent_id=?`).get(appended.root_item_id)!
    expect(child.id).toBeGreaterThan(80)
    expect(child.tag_id).toBe(tag.id)
  } finally { reopened.close() }
})

test('remaps new tags below the sequence and retains their typed and explicit references', async () => {
  const { run, storage_path, structure } = await fixture()
  await run()
  const db = open_v3_storage(storage_path)
  try {
    db.exec(`DELETE FROM item_tags; DELETE FROM items WHERE role='tag'`)
  } finally { db.close() }
  for (const item of structure.items) item.global_id = randomUUID()
  structure.items[0].alias = 'library/book-2'
  structure.tags[0].global_id = randomUUID()
  structure.tags[0].attributes = {
    attachment: `$blob_${hash}`,
    book_texture: {
      version: 1, mode: 'no-spine', image_width: 2, image_height: 2,
      front_file_id: `$blob_${hash}`, back_file_id: null,
    },
  }
  const appended = await run()
  const reopened = open_v3_storage(storage_path)
  try {
    const tag = reopened.prepare(`SELECT id, attributes FROM items WHERE role='tag'`).get()!
    expect(tag.id).toBeGreaterThan(3)
    expect(JSON.parse(String(tag.attributes))).toMatchObject({
      reference_count: 1, attachment: `$blob_${hash}`, book_texture: { front_file_id: hash },
    })
    const root = reopened.prepare('SELECT attributes FROM items WHERE id=?').get(appended.root_item_id)!
    expect(JSON.parse(String(root.attributes)).steps[0].tag.id).toBe(tag.id)
    expect(reopened.prepare('SELECT blob_id FROM blob_references WHERE item_id=?').get(tag.id))
      .toEqual({ blob_id: hash })
  } finally { reopened.close() }
})

test('rejects bad bytes and checks UUID and alias collisions before ingest', async () => {
  const { run, storage_path, structure } = await fixture()
  await expect(run('wrong bytes')).rejects.toThrow(/Blob ID/)
  await expect(fs.stat(storage_path)).rejects.toMatchObject({ code: 'ENOENT' })
  await run()
  await expect(run('wrong bytes')).rejects.toThrow(/global_id/)
  for (const item of structure.items) item.global_id = randomUUID()
  await expect(run('wrong bytes')).rejects.toThrow(/alias/)
  structure.items[0].alias = null
  structure.tags[0].name = 'second'
  structure.items[1].tags = ['second']
  await expect(run('wrong bytes')).rejects.toThrow(/global_id/)
})
