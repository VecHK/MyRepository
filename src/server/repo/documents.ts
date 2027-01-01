import { randomUUID } from 'node:crypto'
import { DOCUMENT_ROOT_ALIAS, type DocumentNode, type DocumentTree, type ItemID, type ItemText } from '../../shared/item'
import { with_v3_transaction, type V3Database } from '../db'

export const ROOT_TAG = DOCUMENT_ROOT_ALIAS
export const VISIBLE_ITEM_SQL = "(items.role <> 'dir' OR items.parent_id IS NOT NULL)"

function ensure_root(db: V3Database): ItemID {
  const root = db.prepare('SELECT id, alias FROM items WHERE alias = ?').get(DOCUMENT_ROOT_ALIAS)
    ?? db.prepare("SELECT id, alias FROM items WHERE role = 'dir' AND parent_id IS NULL").get()
  if (root?.alias === null) {
    db.prepare('UPDATE items SET alias = ? WHERE id = ?').run(DOCUMENT_ROOT_ALIAS, root.id)
  } else if (root && root.alias !== DOCUMENT_ROOT_ALIAS) {
    throw new Error('文档根目录已有其他 alias')
  }
  // Keep the old tag readable, but it is no longer the root's identity.
  const now = Date.now()
  const tag = db.prepare("SELECT id FROM items WHERE role = 'tag' AND name_key = ?").get(ROOT_TAG)
  const tag_id = tag?.id ?? db.prepare(`
    INSERT INTO items(role, title, name_key, attributes, create_date, update_date)
    VALUES ('tag', ?, ?, '{"reference_count":0}', ?, ?)
  `).run(ROOT_TAG, ROOT_TAG, now, now).lastInsertRowid
  const links = db.prepare('SELECT item_id FROM item_tags WHERE tag_id = ?').all(tag_id)
  if (links.length > 1 || (links.length === 1 && links[0].item_id !== root?.id)) {
    throw new Error('sys/document/root 已被其他项目占用，请检查标签关联')
  }
  const root_id = root?.id ?? db.prepare(`
    INSERT INTO items(role, alias, title, attributes, create_date, update_date)
    VALUES ('dir', ?, '文档', '{}', ?, ?)
  `).run(DOCUMENT_ROOT_ALIAS, now, now).lastInsertRowid
  if (!links.length) {
    db.prepare(`
      INSERT INTO item_tags(item_id, tag_id, position)
      SELECT ?, ?, COALESCE(MAX(position), -1) + 1 FROM item_tags WHERE item_id = ?
    `).run(root_id, tag_id, root_id)
  }
  return Number(root_id) as ItemID
}

export function get_document_tree(db: V3Database): DocumentTree {
  return with_v3_transaction(db, () => {
    const root_id = ensure_root(db)
    const nodes = db.prepare(`
      WITH RECURSIVE tree(id) AS (
        VALUES (?) UNION ALL
        SELECT i.id FROM items i JOIN tree ON i.parent_id = tree.id WHERE i.role IN ('dir', 'doc')
      )
      SELECT i.id, i.role, i.title, i.parent_id FROM tree JOIN items i USING(id) WHERE i.id <> ?
    `).all(root_id, root_id) as DocumentNode[]
    return { root_id, nodes }
  })
}

// Called inside the same write transaction as the insert or move. The physical
// sibling slot is independent of the sidebar's locale-aware title ordering.
export function document_slot(db: V3Database, parent_id: ItemID, moving_id?: ItemID): number {
  const parent = db.prepare("SELECT id FROM items WHERE id = ? AND role = 'dir'").get(parent_id)
  if (!parent) throw new Error('目标目录不存在')
  if (moving_id !== undefined) {
    const cycle = db.prepare(`
      WITH RECURSIVE ancestors(id) AS (
        VALUES (?) UNION
        SELECT i.parent_id FROM items i JOIN ancestors a ON i.id = a.id WHERE i.parent_id IS NOT NULL
      ) SELECT 1 FROM ancestors WHERE id = ?
    `).get(parent_id, moving_id)
    if (cycle) throw new Error('不能移动到自身或子目录中')
  }
  const row = db.prepare('SELECT COALESCE(MAX(order_index), -1) + 1 AS slot FROM items WHERE parent_id = ?').get(parent_id)
  return Number(row?.slot)
}

export function move_document_node(db: V3Database, id: ItemID, parent_id: ItemID): void {
  with_v3_transaction(db, () => {
    const item = db.prepare(`
      SELECT parent_id FROM items WHERE id = ? AND role IN ('dir', 'doc') AND parent_id IS NOT NULL
    `).get(id)
    if (!item) throw new Error('仅可移动文档或子目录')
    if (item.parent_id === parent_id) return
    const slot = document_slot(db, parent_id, id)
    const now = Date.now()
    db.prepare('UPDATE items SET parent_id = ?, order_index = ?, update_date = ? WHERE id = ?')
      .run(parent_id, slot, now, id)
    db.prepare('UPDATE items SET update_date = ? WHERE id IN (?, ?)').run(now, item.parent_id, parent_id)
  })
}

export function get_item_text(db: V3Database, id: ItemID): ItemText {
  const row = db.prepare(`
    SELECT content, revision FROM item_texts JOIN items ON id = item_id WHERE id = ? AND role = 'doc'
  `).get(id) as ItemText | undefined
  if (!row) throw new Error('找不到文档')
  return row
}

export function update_item_text(db: V3Database, id: ItemID, text: ItemText): string {
  return with_v3_transaction(db, () => {
    const current = get_item_text(db, id)
    // A retry after a lost response can acknowledge an already committed save.
    if (current.content === text.content) return current.revision
    if (current.revision !== text.revision) {
      throw Object.assign(new Error('文档已在其他窗口修改'), { status: 409 })
    }
    const revision = randomUUID()
    db.prepare('UPDATE item_texts SET content = ?, revision = ? WHERE item_id = ?')
      .run(text.content, revision, id)
    db.prepare('UPDATE items SET update_date = ? WHERE id = ?').run(Date.now(), id)
    return revision
  })
}
