import type { FileID } from 'server/core/File'
import type { Item, ItemID } from 'server/core/Item'
import type { Tag } from 'server/core/Tag'
import {
  collectBookTextureFileIds,
  getBookTexture,
} from '../../../../shared/book-texture'
import {
  REPO_EXPORT_FORMAT,
  REPO_EXPORT_VERSION,
  repo_export_file_path,
  type RepoExportItem,
  type RepoExportStructure,
  type RepoExportTag,
} from '../../../../shared/repo-export'

const MS_PER_SECOND = 1000

export type ExportLoadItems = (ids: ItemID[]) => Promise<Item[]>

export type ExportFileEntry = {
  file_id: FileID
  birth_time: number
  mtime: number
}

export type ExportTree = {
  items: Item[]
  files: ExportFileEntry[]
}

function unix_seconds(date: Date): number {
  return Math.floor(date.getTime() / MS_PER_SECOND)
}

function item_birth_time(item: Item): number {
  return unix_seconds(item.release_date ?? item.create_date)
}

function item_mtime(item: Item): number {
  return unix_seconds(item.update_date)
}

export async function resolve_export_root(
  item: Item,
  load_items: ExportLoadItems,
): Promise<Item> {
  const visited = new Set<ItemID>([item.id])
  let current = item

  while (current.parent !== null) {
    if (visited.has(current.parent)) {
      throw new Error('Item 的父链存在循环，无法导出')
    }
    const parent = (await load_items([current.parent]))[0]
    if (parent === undefined || parent.id !== current.parent) {
      throw new Error(`找不到父Item(id=${current.parent})`)
    }
    visited.add(parent.id)
    current = parent
  }

  return current
}

export async function collect_export_tree(
  root: Item,
  load_items: ExportLoadItems,
): Promise<ExportTree> {
  const items: Item[] = []
  const files: ExportFileEntry[] = []
  const file_index = new Map<FileID, number>()
  const visit_state = new Map<ItemID, 'visiting' | 'done'>()

  function add_file(file_id: FileID, item: Item) {
    if (file_index.has(file_id)) {
      return
    }
    file_index.set(file_id, files.length)
    files.push({
      file_id,
      birth_time: item_birth_time(item),
      mtime: item_mtime(item),
    })
  }

  function collect_item_files(item: Item) {
    if (typeof item.original === 'string') {
      add_file(item.original, item)
    }
    if (item.cover !== null) {
      add_file(item.cover, item)
    }
    const book_texture = getBookTexture(item)
    if (book_texture !== null) {
      for (const file_id of collectBookTextureFileIds(book_texture)) {
        add_file(file_id, item)
      }
    }
  }

  async function visit(item: Item): Promise<void> {
    const state = visit_state.get(item.id)
    if (state === 'done') {
      return
    }
    if (state === 'visiting') {
      throw new Error('Item 树存在循环，无法导出')
    }

    visit_state.set(item.id, 'visiting')
    items.push(item)
    collect_item_files(item)

    if (Array.isArray(item.original) && item.original.length > 0) {
      const children = await load_items(item.original)
      const children_by_id = new Map(children.map(child => [child.id, child]))
      for (const child_id of item.original) {
        const child = children_by_id.get(child_id)
        if (child === undefined) {
          throw new Error(`找不到子Item(id=${child_id})`)
        }
        await visit(child)
      }
    }

    visit_state.set(item.id, 'done')
  }

  await visit(root)
  return { items, files }
}

export function build_repo_export_structure({
  root,
  items,
  tags,
  exported_at,
}: {
  root: Item
  items: readonly Item[]
  tags: readonly Tag[]
  exported_at: string
}): RepoExportStructure {
  const keys = new Map<ItemID, string>()
  items.forEach((item, index) => {
    keys.set(item.id, `item-${index + 1}`)
  })

  const root_key = keys.get(root.id)
  if (root_key === undefined) {
    throw new Error('导出树缺少根 Item')
  }

  const tags_by_id = new Map(tags.map(tag => [tag.id, tag]))
  const used_tags = new Map<string, Tag>()
  for (const item of items) {
    for (const tag_id of item.tags) {
      const tag = tags_by_id.get(tag_id)
      if (tag === undefined) {
        throw new Error(`找不到 Tag(id=${tag_id})`)
      }
      used_tags.set(tag.name, tag)
    }
  }
  const export_tags: RepoExportTag[] = [...used_tags.values()]
    .sort((left, right) => left.name.localeCompare(right.name, 'zh-u-kn-true'))
    .map(tag => ({ name: tag.name, attributes: tag.attributes }))

  const export_items: RepoExportItem[] = items.map(item => {
    const key = keys.get(item.id)
    if (key === undefined) {
      throw new Error(`找不到 Item(id=${item.id}) 的归档 key`)
    }
    const children = Array.isArray(item.original)
      ? item.original.map(child_id => {
        const child_key = keys.get(child_id)
        if (child_key === undefined) {
          throw new Error(`找不到子Item(id=${child_id}) 的归档 key`)
        }
        return child_key
      })
      : []
    return {
      key,
      source_id: item.id,
      title: item.title,
      attributes: item.attributes,
      tags: item.tags.map(tag_id => {
        const tag = tags_by_id.get(tag_id)
        if (tag === undefined) {
          throw new Error(`找不到 Tag(id=${tag_id})`)
        }
        return tag.name
      }),
      children,
      file: typeof item.original === 'string'
        ? repo_export_file_path(item.original)
        : null,
      cover: item.cover === null
        ? null
        : repo_export_file_path(item.cover),
      cover_width: item.cover_width,
      cover_height: item.cover_height,
      release_date: item.release_date === null
        ? null
        : item.release_date.toISOString(),
      create_date: item.create_date.toISOString(),
      update_date: item.update_date.toISOString(),
    }
  })

  return {
    format: REPO_EXPORT_FORMAT,
    version: REPO_EXPORT_VERSION,
    exported_at,
    root: root_key,
    items: export_items,
    tags: export_tags,
  }
}
