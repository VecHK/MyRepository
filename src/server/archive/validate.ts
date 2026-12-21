import { BOOK_TEXTURE_ATTRIBUTE } from '../../shared/book-texture'
import { RepoArchiveError } from './errors'
import { collect_book_texture_file_ids } from './book-texture'
import { archive_file_pool_path, is_safe_archive_file_id } from './path-safety'
import type {
  RepoArchiveItemV2,
  RepoArchiveStructureV2,
  RepoArchiveTagV2,
} from './schema'

export type ValidatedArchiveItem = {
  item: RepoArchiveItemV2
  key: string
  id: number
  parent_id: number | null
  order_index: number | null
  tag_ids: number[]
  book_texture_file_ids: string[]
}

export type ValidatedArchiveTag = RepoArchiveTagV2 & {
  name_key: string
}

export type ValidatedArchive = {
  root_key: string
  root_id: number
  /** DFS pre-order: every parent appears before its children. */
  items: ValidatedArchiveItem[]
  tags: ValidatedArchiveTag[]
  referenced_file_paths: string[]
  unreferenced_file_paths: string[]
}

export type ValidateRepoArchiveOptions = {
  /** Names of regular file entries present in file_pool/ (full archive paths). */
  archive_file_paths: ReadonlySet<string>
}

/**
 * Validate everything that needs more than one record: key uniqueness, the
 * single-root tree shape (no shared children, no cycles), tags, role/kind
 * consistency and every file reference resolving into file_pool.
 *
 * The archive is rejected as a whole when any issue is found.
 */
export function validate_repo_archive_structure(
  structure: RepoArchiveStructureV2,
  options: ValidateRepoArchiveOptions,
): ValidatedArchive {
  const issues: string[] = []
  const add_issue = (message: string) => {
    issues.push(message)
  }

  const items_by_key = new Map<string, RepoArchiveItemV2>()
  const item_key_by_id = new Map<number, string>()
  for (const item of structure.items) {
    if (items_by_key.has(item.key)) {
      add_issue(`Item key 重复: ${JSON.stringify(item.key)}`)
    } else {
      items_by_key.set(item.key, item)
    }
    if (item_key_by_id.has(item.source_id)) {
      add_issue(
        `Item source_id 重复: ${item.source_id}（${item_key_by_id.get(item.source_id)} 与 ${item.key}）`,
      )
    } else {
      item_key_by_id.set(item.source_id, item.key)
    }
  }

  const root_item = items_by_key.get(structure.root)
  if (root_item === undefined) {
    add_issue(`root 指向不存在的 Item key: ${JSON.stringify(structure.root)}`)
  }

  // role/kind/file consistency (mirrors the v3 SQLite CHECK constraints).
  for (const item of structure.items) {
    if (item.role === 'entity') {
      if (item.kind === null) {
        add_issue(`Item(${item.key}) role=entity 时必须提供 kind`)
      }
      if (item.file !== null) {
        add_issue(`Item(${item.key}) role=entity 时 file 必须为 null`)
      }
    } else {
      if (item.kind !== null) {
        add_issue(`Item(${item.key}) role=${item.role} 时 kind 必须为 null`)
      }
      if (item.file === null) {
        add_issue(`Item(${item.key}) role=${item.role} 时必须提供 file`)
      }
      if (item.children.length > 0) {
        add_issue(`Item(${item.key}) role=${item.role} 时不能有 children（v2 归档中文件 Item 是叶子）`)
      }
    }
  }

  // children: every key resolves, no duplicate per parent, no shared child.
  const parent_of = new Map<string, { parent_key: string; order_index: number }>()
  for (const item of structure.items) {
    const seen_children = new Set<string>()
    item.children.forEach((child_key, index) => {
      if (seen_children.has(child_key)) {
        add_issue(`Item(${item.key}) 的 children 重复: ${JSON.stringify(child_key)}`)
        return
      }
      seen_children.add(child_key)
      if (child_key === item.key) {
        add_issue(`Item(${item.key}) 的 children 包含自身（环）`)
        return
      }
      if (!items_by_key.has(child_key)) {
        add_issue(`Item(${item.key}) 的 children 引用了不存在的 key: ${JSON.stringify(child_key)}`)
        return
      }
      if (parent_of.has(child_key)) {
        add_issue(
          `不支持共享子项：${JSON.stringify(child_key)} 同时被 ` +
            `${JSON.stringify(parent_of.get(child_key)!.parent_key)} 与 ${JSON.stringify(item.key)} 引用`,
        )
        return
      }
      parent_of.set(child_key, { parent_key: item.key, order_index: index })
    })
  }

  if (root_item !== undefined) {
    if (parent_of.has(root_item.key)) {
      add_issue(`root 不能是其它 Item 的子项: ${JSON.stringify(root_item.key)}`)
    }
    for (const item of structure.items) {
      if (item.key !== root_item.key && !parent_of.has(item.key)) {
        add_issue(
          `Item(${JSON.stringify(item.key)}) 不是 root，但没有任何父项（一个归档只能有一棵顶层树）`,
        )
      }
    }
  }

  // DFS from root: detects cycles and unreachable items, and gives us an
  // insertion order in which parents always come before children.
  const ordered_keys: string[] = []
  const visit_state = new Map<string, 'visiting' | 'done'>()
  const reported_cycles = new Set<string>()
  function visit(key: string): void {
    const state = visit_state.get(key)
    if (state === 'done') {
      return
    }
    if (state === 'visiting') {
      if (!reported_cycles.has(key)) {
        reported_cycles.add(key)
        add_issue(`Item 树存在环（涉及 ${JSON.stringify(key)}）`)
      }
      return
    }
    const item = items_by_key.get(key)
    if (item === undefined) {
      return
    }
    visit_state.set(key, 'visiting')
    ordered_keys.push(key)
    for (const child_key of item.children) {
      if (items_by_key.has(child_key)) {
        visit(child_key)
      }
    }
    visit_state.set(key, 'done')
  }
  if (root_item !== undefined) {
    visit(root_item.key)
    for (const item of structure.items) {
      const state = visit_state.get(item.key)
      if (state !== 'done' && !reported_cycles.has(item.key)) {
        add_issue(`Item(${JSON.stringify(item.key)}) 无法从 root 到达（孤立项或位于环中）`)
      }
    }
  }

  // Archive tags: source_id primary keys must be unique; names are unique by
  // JS-toLowerCase name_key (the v3 Tag Item name_key UNIQUE index).
  const tags_by_id = new Map<number, RepoArchiveTagV2>()
  const tags_by_key = new Map<string, RepoArchiveTagV2>()
  for (const tag of structure.tags) {
    if (tags_by_id.has(tag.source_id)) {
      add_issue(`Tag source_id 重复: ${tag.source_id}（${JSON.stringify(tag.name)}）`)
    } else {
      tags_by_id.set(tag.source_id, tag)
    }
    const name_key = tag.name.toLowerCase()
    const existing = tags_by_key.get(name_key)
    if (existing !== undefined) {
      add_issue(
        `Tag 名称大小写不敏感重复: ${JSON.stringify(existing.name)} 与 ${JSON.stringify(tag.name)}`,
      )
    } else {
      tags_by_key.set(name_key, tag)
    }
  }

  const tag_ids_by_item = new Map<string, number[]>()
  for (const item of structure.items) {
    const tag_ids: number[] = []
    const seen_tag_ids = new Set<number>()
    for (const tag_name of item.tags) {
      const tag = tags_by_key.get(tag_name.toLowerCase())
      if (tag === undefined) {
        add_issue(
          `Item(${JSON.stringify(item.key)}) 的 tags 引用了顶层 tags 中不存在的名称: ${JSON.stringify(tag_name)}`,
        )
        continue
      }
      if (seen_tag_ids.has(tag.source_id)) {
        add_issue(
          `Item(${JSON.stringify(item.key)}) 的 tags 重复引用同一个 Tag: ${JSON.stringify(tag_name)}`,
        )
        continue
      }
      seen_tag_ids.add(tag.source_id)
      tag_ids.push(tag.source_id)
    }
    tag_ids_by_item.set(item.key, tag_ids)
  }

  // file references: `file`, `cover`, and book_texture FileIDs must all be
  // regular file entries in this archive.
  const archive_file_paths = options.archive_file_paths
  const referenced_file_paths = new Set<string>()
  const book_texture_file_ids_by_item = new Map<string, string[]>()
  for (const item of structure.items) {
    for (const field of ['file', 'cover'] as const) {
      const path = item[field]
      if (path === null) {
        continue
      }
      referenced_file_paths.add(path)
      if (!archive_file_paths.has(path)) {
        add_issue(
          `Item(${JSON.stringify(item.key)}) 的 ${field} 引用了归档中不存在的文件: ${JSON.stringify(path)}`,
        )
      }
    }

    const raw_book_texture = item.attributes[BOOK_TEXTURE_ATTRIBUTE]
    if (raw_book_texture === undefined) {
      book_texture_file_ids_by_item.set(item.key, [])
      continue
    }
    let file_ids: string[] = []
    try {
      file_ids = collect_book_texture_file_ids(raw_book_texture, item.key)
    } catch (error) {
      if (error instanceof RepoArchiveError) {
        add_issue(error.message)
      } else {
        throw error
      }
    }
    book_texture_file_ids_by_item.set(item.key, file_ids)
    for (const file_id of file_ids) {
      if (!is_safe_archive_file_id(file_id)) {
        add_issue(
          `Item(${JSON.stringify(item.key)}) 的 book_texture FileID 非法: ${JSON.stringify(file_id)}`,
        )
        continue
      }
      const path = archive_file_pool_path(file_id)
      referenced_file_paths.add(path)
      if (!archive_file_paths.has(path)) {
        add_issue(
          `Item(${JSON.stringify(item.key)}) 的 book_texture 引用了归档中不存在的文件: ${JSON.stringify(file_id)}`,
        )
      }
    }
  }

  if (issues.length > 0) {
    throw new RepoArchiveError('invalid_graph', '归档引用关系校验失败', issues)
  }

  const items: ValidatedArchiveItem[] = ordered_keys
    .map(key => items_by_key.get(key))
    .filter((item): item is RepoArchiveItemV2 => item !== undefined)
    .map(item => {
      const parent = parent_of.get(item.key)
      return {
        item,
        key: item.key,
        id: item.source_id,
        parent_id: parent === undefined
          ? null
          : items_by_key.get(parent.parent_key)!.source_id,
        order_index: parent === undefined ? null : parent.order_index,
        tag_ids: tag_ids_by_item.get(item.key) ?? [],
        book_texture_file_ids: book_texture_file_ids_by_item.get(item.key) ?? [],
      }
    })

  const tags: ValidatedArchiveTag[] = structure.tags
    .map(tag => ({ ...tag, name_key: tag.name.toLowerCase() }))
    .sort((left, right) => left.source_id - right.source_id)

  const unreferenced_file_paths = [...archive_file_paths]
    .filter(path => !referenced_file_paths.has(path))
    .sort()

  return {
    root_key: structure.root,
    root_id: root_item!.source_id,
    items,
    tags,
    referenced_file_paths: [...referenced_file_paths].sort(),
    unreferenced_file_paths,
  }
}
