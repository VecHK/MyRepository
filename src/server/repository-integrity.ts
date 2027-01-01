import type { DatabaseSync } from 'node:sqlite'
import { extractBlobReferences } from '../shared/blob-id'
import { DOCUMENT_ROOT_ALIAS, REPOSITORY_OPTIONS_ALIAS } from '../shared/item'
import { fromAttributes } from './gc/references'

type Issue = { item_id: number | null, message: string }
type Section = { title: string, count: number, issues: Issue[] }
type Report = (message: string, item_id?: number) => void
const SAMPLE_LIMIT = 100
const BATCH_SIZE = 128

function checkTree(db: DatabaseSync, report: Report) {
  const parents = new Map<number, number>()
  const links = db.prepare(`
    SELECT i.id, i.role, i.parent_id, p.role AS parent_role, i.order_index
    FROM items i LEFT JOIN items p ON p.id = i.parent_id
    WHERE i.parent_id IS NOT NULL OR i.order_index IS NOT NULL OR i.role = 'doc'`)
  for (const row of links.iterate()) {
    const id = Number(row.id)
    if (row.parent_id === null) {
      report('缺少父项目', id)
      continue
    }
    parents.set(id, Number(row.parent_id))
    if (row.order_index === null || Number(row.order_index) < 0) report('子项目排序位置无效', id)
    const expected = row.role === 'dir' || row.role === 'doc' ? 'dir' : 'entity'
    if (row.parent_role === null) report(`父项目 #${row.parent_id} 不存在`, id)
    else if (row.role === 'tag' || row.parent_role !== expected) {
      report(`${row.role} 不能挂在 ${row.parent_role} #${row.parent_id} 下`, id)
    }
  }
  // Consume each edge once; only the repeated suffix belongs to the cycle.
  for (const start of parents.keys()) {
    const path = new Set<number>()
    let id = start
    while (parents.has(id)) {
      path.add(id)
      const parent = parents.get(id)!
      parents.delete(id)
      id = parent
    }
    if (path.has(id)) {
      let inCycle = false
      for (const member of path) {
        if (member === id) inCycle = true
        if (inCycle) report('父子关系形成循环', member)
      }
    }
  }
}

function checkTags(db: DatabaseSync, report: Report) {
  for (const row of db.prepare(`
    SELECT r.item_id, r.tag_id FROM item_tags r
    LEFT JOIN items i ON i.id = r.item_id LEFT JOIN items t ON t.id = r.tag_id
    WHERE i.id IS NULL OR i.role = 'tag' OR t.role IS NOT 'tag'`).iterate()) {
    report(`无效的标签关联：标签 #${row.tag_id}`, Number(row.item_id))
  }
  for (const row of db.prepare(`
    SELECT t.id, json_extract(t.attributes, '$.reference_count') AS stored, count(r.item_id) AS actual
    FROM items t LEFT JOIN item_tags r ON r.tag_id = t.id WHERE t.role = 'tag'
    GROUP BY t.id HAVING stored IS NOT actual OR json_type(t.attributes, '$.reference_count') IS NOT 'integer'
  `).iterate()) {
    report(`标签引用计数为 ${row.stored}，实际为 ${row.actual}`, Number(row.id))
  }
}

function checkAliases(db: DatabaseSync, report: Report) {
  // Both singletons are lazy: a new, empty repository needs neither.
  // A plain entity may use the same kind as the options item. Only the
  // reserved alias or an existing legacy binding identifies a singleton.
  for (const row of db.prepare(`
    SELECT id, role, kind, parent_id, alias FROM items
    WHERE alias GLOB 'sys/*' OR (role = 'dir' AND parent_id IS NULL)
      OR (kind = 'repository-options' AND id IN (
        SELECT r.item_id FROM item_tags r JOIN items t ON t.id = r.tag_id
        WHERE t.role = 'tag' AND t.name_key = 'sys/repository_options'
      ))
  `).iterate()) {
    const expected = row.role === 'dir' && row.parent_id === null ? DOCUMENT_ROOT_ALIAS
      : row.role === 'entity' && row.kind === 'repository-options' ? REPOSITORY_OPTIONS_ALIAS : null
    if (row.alias !== expected) {
      report(expected ? `系统别名应为 ${expected}，当前为 ${row.alias ?? '空'}` : `错误绑定系统别名 ${row.alias}`, Number(row.id))
    }
  }
  for (const row of db.prepare(`
    SELECT r.item_id FROM item_tags r JOIN items t ON t.id = r.tag_id JOIN items i ON i.id = r.item_id
    WHERE t.role = 'tag' AND t.name_key = ? AND (i.role <> 'dir' OR i.parent_id IS NOT NULL)
  `).iterate(DOCUMENT_ROOT_ALIAS)) report('文档根目录标签绑定了其他项目', Number(row.item_id))
}

function checkDocuments(db: DatabaseSync, report: Report) {
  for (const row of db.prepare(`
    SELECT i.id, t.item_id FROM items i LEFT JOIN item_texts t ON t.item_id = i.id
    WHERE i.role = 'doc' AND (t.item_id IS NULL OR trim(t.revision) = '' OR instr(t.content, char(0)) > 0)
  `).iterate()) {
    report(row.item_id === null ? '文档缺少正文记录' : '文档版本号为空或正文含空字符', Number(row.id))
  }
  for (const row of db.prepare(`
    SELECT t.item_id FROM item_texts t LEFT JOIN items i ON i.id = t.item_id WHERE i.role IS NOT 'doc'
  `).iterate()) report('正文记录没有对应的文档', Number(row.item_id))
}

function checkFts(db: DatabaseSync, report: Report) {
  // SQLite's integrity_check invokes FTS5 xIntegrity without an INSERT command.
  // Contentless FTS cannot compare against the source: also verify membership.
  for (const row of db.prepare(`
    SELECT i.id FROM items i WHERE role <> 'tag' AND NOT EXISTS (
      SELECT 1 FROM item_fts WHERE rowid = i.id
    )
  `).iterate()) report('全文索引缺少项目', Number(row.id))
  for (const row of db.prepare(`
    SELECT f.rowid AS id FROM item_fts f LEFT JOIN items i ON i.id = f.rowid
    WHERE i.id IS NULL OR i.role = 'tag'
  `).iterate()) report('全文索引含多余项目', Number(row.id))
}

function checkBlobs(db: DatabaseSync, report: Report) {
  for (const row of db.prepare(`
    SELECT i.id, i.blob_id FROM items i LEFT JOIN blobs b ON b.id = i.blob_id
    WHERE i.blob_id IS NOT NULL AND (b.id IS NULL OR
      (i.role = 'image' AND (b.mime NOT LIKE 'image/%' OR b.width IS NULL OR b.height IS NULL)))
    UNION ALL
    SELECT t.image_id, t.blob_id FROM item_thumbnails t
    LEFT JOIN items i ON i.id = t.image_id LEFT JOIN blobs b ON b.id = t.blob_id
    WHERE i.role IS NOT 'image' OR b.id IS NULL
  `).iterate()) report(`原文件或缩略图关联无效：${row.blob_id}`, Number(row.id))

  const items = db.prepare(`
    SELECT i.id, i.attributes, t.content FROM items i LEFT JOIN item_texts t ON t.item_id = i.id
    WHERE i.id > ? ORDER BY i.id LIMIT ?`)
  const refs = db.prepare(`
    SELECT item_id, source, blob_id FROM blob_references WHERE item_id > ? AND item_id <= ?
    ORDER BY item_id, source`)
  let cursor = Number.MIN_SAFE_INTEGER
  while (true) {
    // Stream bodies so even a batch of large documents retains only its hashes.
    const expected = new Map<number, { attributes: Set<string>, document: Set<string> }>()
    let last = cursor
    for (const row of items.iterate(cursor, BATCH_SIZE)) {
      last = Number(row.id)
      expected.set(last, {
        attributes: fromAttributes(String(row.attributes)),
        document: extractBlobReferences(String(row.content ?? '')),
      })
    }
    // Include orphans in ID gaps and past the end of the items table.
    if (expected.size < BATCH_SIZE) last = Number.MAX_SAFE_INTEGER
    for (const row of refs.iterate(cursor, last)) {
      const id = Number(row.item_id)
      const source = row.source
      if ((source !== 'attributes' && source !== 'document') || !expected.get(id)?.[source].delete(String(row.blob_id))) {
        report(`${source} 引用索引多出 ${row.blob_id}`, id)
      }
    }
    for (const [id, sources] of expected) {
      for (const [source, hashes] of Object.entries(sources)) {
        for (const hash of hashes) report(`${source} 引用索引缺少 ${hash}`, id)
      }
    }
    if (last === Number.MAX_SAFE_INTEGER) break
    cursor = last
  }
  for (const row of db.prepare(`
    SELECT u.item_id, u.blob_id FROM blob_uses u JOIN blob_unreferenced b USING(blob_id)
  `).iterate()) report(`仍在使用的 Blob 被标记为未引用：${row.blob_id}`, Number(row.item_id))
}

export function checkRepositoryIntegrity(db: DatabaseSync) {
  const sections: Section[] = []
  function check(title: string, run: (db: DatabaseSync, report: Report) => void) {
    const section: Section = { title, count: 0, issues: [] }
    sections.push(section)
    const report: Report = (message, item_id) => {
      section.count++
      if (section.issues.length < SAMPLE_LIMIT) section.issues.push({ item_id: item_id ?? null, message })
    }
    try {
      run(db, report)
    } catch (error) {
      report(`检查未完成：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // Unlike with_v3_transaction, this snapshot never acquires a write lock
  // or flushes pending GC references (which could hide the inconsistency).
  db.exec('SAVEPOINT repository_integrity')
  try {
    const checked_items = Number(db.prepare('SELECT count(*) AS n FROM items').get()!.n)
    check('SQLite 与外键', (db, report) => {
      for (const row of db.prepare('PRAGMA integrity_check').iterate()) {
        if (row.integrity_check !== 'ok') report(String(row.integrity_check))
      }
      for (const row of db.prepare('PRAGMA foreign_key_check').iterate()) {
        report(`${row.table} 的第 ${row.rowid} 行引用了不存在的 ${row.parent} 记录`)
      }
    })
    check('项目树', checkTree)
    check('标签与引用计数', checkTags)
    check('系统别名', checkAliases)
    check('文档与正文', checkDocuments)
    check('全文索引', checkFts)
    check('Blob 引用索引', checkBlobs)
    return { checked_items, issue_count: sections.reduce((sum, s) => sum + s.count, 0), sections }
  } finally {
    db.exec('RELEASE repository_integrity')
  }
}
