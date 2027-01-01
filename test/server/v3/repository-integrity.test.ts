import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createApi } from '../../../src/server/api'
import { flushBlobReferences } from '../../../src/server/gc/references'
import { registerItemIdentity } from '../../../src/server/item-identity'
import type { V3Repository } from '../../../src/server/repo/repository'
import { checkRepositoryIntegrity } from '../../../src/server/repository-integrity'
import { V3_SCHEMA_SQL } from '../../../src/server/schema'

let db: DatabaseSync
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  registerItemIdentity(db)
  db.exec(V3_SCHEMA_SQL)
})
afterEach(() => db.close())

function check() {
  db.exec('PRAGMA query_only = ON')
  const changes = db.prepare('SELECT total_changes()').get()
  const result = checkRepositoryIntegrity(db)
  expect(db.prepare('SELECT total_changes()').get()).toEqual(changes)
  expect(db.isTransaction).toBe(false)
  expect(JSON.stringify(result)).not.toContain('检查未完成')
  return result
}

test('does not initialize system items or repair dirty indexes while checking', () => {
  expect(check()).toMatchObject({ checked_items: 0, issue_count: 0 })
})

test('the action needs only the database and rejects write options', async () => {
  db.exec('PRAGMA query_only = ON')
  const app = createApi({
    db, blob_health: { is_blocked: () => false }, is_locked: () => false,
  } as V3Repository)
  const post = (payload?: unknown) => app.request('/action', {
    method: 'POST', body: JSON.stringify({ action: 'checkRepositoryIntegrity', payload }),
  })
  const response = await post()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ checked_items: 0, issue_count: 0 })
  expect((await post({ repair: true })).status).toBe(400)
})

test('finds invalid links, cycles without their inbound paths, tags, document and FTS issues by item ID', () => {
  db.exec(`
    INSERT INTO items(id, role, kind, title, attributes, create_date, update_date) VALUES
      (1,'entity','test','child','{}',0,0), (2,'entity','test','a','{}',0,0),
      (3,'entity','test','b','{}',0,0), (4,'dir',NULL,'root','{}',0,0),
      (5,'entity','repository-options','options','{}',0,0);
    UPDATE items SET parent_id=2,order_index=0 WHERE id=1;
    UPDATE items SET parent_id=3,order_index=1 WHERE id=2;
    UPDATE items SET parent_id=2,order_index=1 WHERE id=3;
    INSERT INTO items(id,role,title,name_key,attributes,create_date,update_date)
      VALUES(6,'tag','sys/repository_options','sys/repository_options','{"reference_count":2}',0,0);
    INSERT INTO item_tags VALUES(5,6,0);
    INSERT INTO items(id,role,title,parent_id,order_index,attributes,create_date,update_date)
      VALUES(7,'doc','bad parent',1,0,'{}',0,0);
    INSERT INTO item_texts VALUES(1,'not a doc','rev');
    DELETE FROM item_fts WHERE rowid=7;
    INSERT INTO item_fts(rowid,title,content) VALUES(6,'tag','');
  `)
  const { sections } = check()
  const ids = (section: string) => sections.find(s => s.title === section)!.issues.map(i => i.item_id).sort()
  expect(ids('项目树')).toEqual([2, 3, 7])
  expect(ids('标签与引用计数')).toEqual([6])
  expect(ids('系统别名')).toEqual([4, 5])
  expect(ids('文档与正文')).toEqual([1, 7])
  expect(ids('全文索引')).toEqual([6, 7])
})

test('reports broken foreign keys and references beyond the last existing item', () => {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    INSERT INTO items(id,role,kind,title,attributes,parent_id,order_index,create_date,update_date)
      VALUES(1,'entity','repository-options','plain','{}',9,0,0,0);
    INSERT INTO blob_references VALUES('${'a'.repeat(64)}',123,'document');
  `)
  const { sections } = check()
  expect(sections.find(s => s.title === 'SQLite 与外键')?.count).toBe(2)
  expect(sections.find(s => s.title === '项目树')?.issues[0].item_id).toBe(1)
  expect(sections.find(s => s.title === '系统别名')?.count).toBe(0)
  expect(sections.find(s => s.title === 'Blob 引用索引')?.issues[0].item_id).toBe(123)
})

test('compares both directions by item and source across batches, including escaped attributes', () => {
  const a = 'a'.repeat(64)
  const b = 'b'.repeat(64)
  db.exec(`
    WITH RECURSIVE ids(id) AS (VALUES(1) UNION ALL SELECT id+1 FROM ids WHERE id<256)
    INSERT INTO items(id,role,kind,title,attributes,create_date,update_date)
      SELECT id,'entity','test','entity','{}',0,0 FROM ids;
    INSERT INTO items(id,role,alias,title,attributes,create_date,update_date)
      VALUES(257,'dir','sys/document/root','root','{}',0,0);
    INSERT INTO items(id,role,title,parent_id,order_index,attributes,create_date,update_date)
      VALUES(258,'doc','doc',257,0,'{"note":"$blob_\\u0061${a.slice(1)}"}',0,0);
    INSERT INTO item_texts VALUES(258,'$blob_${b}','revision');
  `)
  flushBlobReferences(db)
  expect(check()).toMatchObject({ checked_items: 258, issue_count: 0 })
  db.exec(`
    PRAGMA query_only = OFF;
    DELETE FROM blob_references;
    INSERT INTO blob_references VALUES('${b}',258,'attributes'),('${a}',128,'document');
  `)
  const report = check()
  const issues = report.sections.find(s => s.title === 'Blob 引用索引')!.issues
  expect(issues.map(i => i.item_id)).toEqual([128, 258, 258, 258])
  expect(issues.map(i => i.message)).toEqual(expect.arrayContaining([
    `attributes 引用索引缺少 ${a}`, `document 引用索引缺少 ${b}`,
    `attributes 引用索引多出 ${b}`, `document 引用索引多出 ${a}`,
  ]))
})

test('counts every issue but bounds response size', () => {
  db.exec(`
    WITH RECURSIVE ids(id) AS (VALUES(1) UNION ALL SELECT id+1 FROM ids WHERE id<200)
    INSERT INTO items(id,role,kind,title,attributes,create_date,update_date)
      SELECT id,'entity','test','item','{}',0,0 FROM ids;
    DELETE FROM item_fts;
  `)
  const report = check()
  expect(report.issue_count).toBe(200)
  expect(report.sections.find(s => s.title === '全文索引')!.issues).toHaveLength(100)
})
