import type { BlobMeta, Item, ItemAddInput, ItemID } from '../../../shared/item'
import { item_role_of_file_mime } from '../../../shared/item'
import type { TagID } from '../../../shared/tag'
import { requestAction } from 'web/api/action'
import { baseURL } from 'web/utils/request'

import type { ImportDropSource } from './import-drop'

type SavedFile = {
  item: Item
}

export type ImportCreatedItems = {
  file_items: Item[]
  root_item: Item
}

export type UploadImportSourceOptions = {
  /** Final tags for each file, in the same order as source.files. */
  file_tags: readonly (readonly TagID[])[]
  /** Final tags for the top-level Item (for a single file, include its file tags). */
  top_level_tags: readonly TagID[]
  /** Attributes applied only to the top-level item. */
  top_level_attributes?: Item['attributes']
  /** Apply further option steps after all Items exist. Returning an Item replaces the root. */
  after_create?: (created: ImportCreatedItems) => Promise<Item | void> | Item | void
}

async function upload_blob(file: File): Promise<BlobMeta> {
  const form = new FormData()
  form.append('file', file, file.name)
  const response = await fetch(baseURL`blobs`, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) {
    throw new Error(`上传文件失败（${response.status}）`)
  }
  const blob = await response.json() as BlobMeta
  if (typeof blob?.id !== 'string' || blob.id.length === 0) {
    throw new Error('上传文件接口没有返回 BlobMeta')
  }
  return blob
}

async function save_file_as_item(
  file: File,
  tags: readonly TagID[],
  attributes: Item['attributes'],
): Promise<SavedFile> {
  const blob = await upload_blob(file)

  const role = item_role_of_file_mime(blob.mime)
  const payload: ItemAddInput = role === 'image'
    ? {
      role: 'image',
      blob_id: blob.id,
      title: file.name,
      tags: [...tags],
      attributes,
      release_date: null,
    }
    : {
      role: 'file',
      blob_id: blob.id,
      title: file.name,
      tags: [...tags],
      attributes,
      release_date: null,
    }
  const item = await requestAction('addItem', payload)
  return { item }
}

async function cleanup_partial_import(item_ids: ItemID[]) {
  for (const item_id of [...item_ids].reverse()) {
    try {
      await requestAction('deleteItemRecursive', item_id)
    } catch (error) {
      console.warn('清理已创建的导入 Item 失败', item_id, error)
    }
  }
}

export type ImportUploadProgress = {
  done: number
  total: number
}

export async function upload_import_source(
  source: ImportDropSource,
  options: UploadImportSourceOptions,
  on_progress: (progress: ImportUploadProgress) => void = () => undefined,
): Promise<{ item_ids: ItemID[]; root_item: Item }> {
  const { file_tags, top_level_tags, top_level_attributes = {} } = options
  if (source.files.length === 0) {
    throw new Error('这个文件夹里没有可导入的文件')
  }
  if (file_tags.length !== source.files.length) {
    throw new Error('文件标签数量与拖入文件数量不一致')
  }

  const created_item_ids: ItemID[] = []
  // Uploaded blobs are content-addressed and may be shared; failed imports only
  // remove the item rows, orphan blobs are left to GC.
  const total = source.files.length

  try {
    if (source.kind === 'file') {
      const saved = await save_file_as_item(
        source.files[0].file,
        top_level_tags,
        top_level_attributes,
      )
      created_item_ids.push(saved.item.id)
      on_progress({ done: 1, total })
      const root_item = await options.after_create?.({
        file_items: [saved.item],
        root_item: saved.item,
      }) ?? saved.item
      return { item_ids: created_item_ids, root_item }
    }

    const saved_files: SavedFile[] = []
    for (let index = 0; index < source.files.length; index += 1) {
      const saved = await save_file_as_item(
        source.files[index].file,
        file_tags[index],
        {},
      )
      saved_files.push(saved)
      created_item_ids.push(saved.item.id)
      on_progress({ done: index + 1, total })
    }

    const parent = await requestAction('addItem', {
      role: 'entity',
      kind: 'manga',
      title: source.name,
      tags: [...top_level_tags],
      attributes: top_level_attributes,
      children: saved_files.map(saved => saved.item.id),
      release_date: null,
    })
    created_item_ids.push(parent.id)
    const root_item = await options.after_create?.({
      file_items: saved_files.map(saved => saved.item),
      root_item: parent,
    }) ?? parent
    return { item_ids: created_item_ids, root_item }
  } catch (error) {
    await cleanup_partial_import(created_item_ids)
    throw error
  }
}
