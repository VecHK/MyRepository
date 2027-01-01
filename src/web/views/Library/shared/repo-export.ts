import { attributeBlobReferences, formatBlobId, isBlobId, publicTextureIds } from '../../../../shared/blob-id'
import { item_tag_ids } from '../../../../shared/item'
import type { Item, ItemID } from '../../../../shared/item'
import type { Tag } from '../../../../shared/tag'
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
  /** Content-addressed blob id (the archive's file_pool file name). */
  file_id: string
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

  while (current.parent_id !== null) {
    if (visited.has(current.parent_id)) {
      throw new Error('Item 的父链存在循环，无法导出')
    }
    const parent = (await load_items([current.parent_id]))[0]
    if (parent === undefined || parent.id !== current.parent_id) {
      throw new Error(`找不到父Item(id=${current.parent_id})`)
    }
    visited.add(parent.id)
    current = parent
  }

  return current
}

export async function collect_export_tree(
  root: Item,
  load_items: ExportLoadItems,
  tags: readonly Tag[] = [],
): Promise<ExportTree> {
  const items: Item[] = []
  const files: ExportFileEntry[] = []
  const file_index = new Map<string, number>()
  const visit_state = new Map<ItemID, 'visiting' | 'done'>()

  function add_file(file_id: string, item: Item) {
    if (isBlobId(file_id)) file_id = formatBlobId(file_id)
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
    if (item.blob_id !== null) {
      add_file(item.blob_id, item)
    }
    if (item.cover !== null) {
      add_file(item.cover.blob_id, item)
    }
    const { texture, hashes } = attributeBlobReferences(item.attributes, 'explicit')
    for (const file_id of texture ?? []) add_file(file_id, item)
    for (const hash of hashes) add_file(hash, item)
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

    if (item.children.length > 0) {
      const children = await load_items(item.children)
      const children_by_id = new Map(children.map(child => [child.id, child]))
      for (const child_id of item.children) {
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
  for (const tag of tags) collect_item_files(tag)
  return { items, files }
}

function export_attributes(attributes: Item['attributes']) {
  return attributes.book_texture ? {
    ...attributes,
    book_texture: publicTextureIds(attributes.book_texture) as Item['attributes'][string],
  } : attributes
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
  // The archive carries every Tag (not just the ones referenced by this tree)
  // with its source_id so the importer can preserve TagIDs (saved queries and
  // browser-local listing preferences embed them).
  const export_tags: RepoExportTag[] = [...tags]
    .sort((left, right) => left.id - right.id)
    .map(tag => {
      const { reference_count: _reference_count, ...user_attributes } = tag.attributes
      return {
        source_id: tag.id,
        global_id: tag.global_id,
        alias: tag.alias?.startsWith('sys/') ? null : tag.alias,
        name: tag.title,
        attributes: export_attributes(user_attributes),
      }
    })

  const export_items: RepoExportItem[] = items.map(item => {
    if (item.role === 'tag') {
      throw new Error(`Tag Item(id=${item.id}) 不能出现在内容导出树中`)
    }
    if (item.role === 'dir' || item.role === 'doc') {
      throw new Error('archive v3 不支持文档目录与正文')
    }
    const key = keys.get(item.id)
    if (key === undefined) {
      throw new Error(`找不到 Item(id=${item.id}) 的归档 key`)
    }
    const children = item.children.map(child_id => {
      const child_key = keys.get(child_id)
      if (child_key === undefined) {
        throw new Error(`找不到子Item(id=${child_id}) 的归档 key`)
      }
      return child_key
    })
    return {
      key,
      source_id: item.id,
      global_id: item.global_id,
      alias: item.alias?.startsWith('sys/') ? null : item.alias,
      role: item.role,
      kind: item.kind,
      title: item.title,
      attributes: export_attributes(item.attributes),
      tags: item_tag_ids(item).map(tag_id => {
        const tag = tags_by_id.get(tag_id)
        if (tag === undefined) {
          throw new Error(`找不到 Tag(id=${tag_id})`)
        }
        return tag.title
      }),
      children,
      file: item.blob_id === null
        ? null
        : repo_export_file_path(item.blob_id),
      cover: item.cover === null
        ? null
        : repo_export_file_path(item.cover.blob_id),
      cover_width: item.cover?.width ?? 0,
      cover_height: item.cover?.height ?? 0,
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
