import type { FileID } from 'server/core/File'
import type { Item, ItemID } from 'server/core/Item'
import type { TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'
import { baseURL } from 'web/utils/request'

import { is_image_file } from './import-drop'
import type { ImportDropSource } from './import-drop'

type SavedFile = {
  item: Item
}

async function upload_original(file: File): Promise<FileID> {
  const form = new FormData()
  form.append('file', file, file.name)
  const response = await fetch(baseURL`file`, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) {
    throw new Error(`上传文件失败（${response.status}）`)
  }
  const file_id = await response.json()
  if (typeof file_id !== 'string' || file_id.length === 0) {
    throw new Error('上传文件接口没有返回 FileID')
  }
  return file_id as FileID
}

async function save_file_as_item(
  file: File,
  tags: TagID[],
  uploaded_file_ids: FileID[],
): Promise<SavedFile> {
  const original = await upload_original(file)
  uploaded_file_ids.push(original)

  let cover: FileID | null = null
  let cover_width = 0
  let cover_height = 0
  if (is_image_file(file)) {
    const thumbnail = await requestAction('generateThumb', { file_id: original })
    uploaded_file_ids.push(thumbnail.id)
    cover = thumbnail.id
    cover_width = thumbnail.dimession.width ?? 0
    cover_height = thumbnail.dimession.height ?? 0
  }

  const item = await requestAction('addItem', {
    title: file.name,
    tags,
    attributes: {},
    cover,
    cover_width,
    cover_height,
    original,
    parent: null,
    release_date: null,
  })
  return { item }
}

async function delete_file_quietly(file_id: FileID) {
  try {
    const response = await fetch(baseURL`file/${encodeURIComponent(file_id)}`, {
      method: 'DELETE',
    })
    if (!response.ok) {
      console.warn('清理上传文件失败', file_id, response.status)
    }
  } catch (error) {
    console.warn('清理上传文件时出错', file_id, error)
  }
}

async function cleanup_partial_import(item_ids: ItemID[], file_ids: FileID[]) {
  for (const item_id of [...item_ids].reverse()) {
    try {
      await requestAction('deleteItemRecursive', item_id)
    } catch (error) {
      console.warn('清理已创建的导入 Item 失败', item_id, error)
    }
  }
  await Promise.all(file_ids.map(delete_file_quietly))
}

export type ImportUploadProgress = {
  done: number
  total: number
}

export async function upload_import_source(
  source: ImportDropSource,
  tags: TagID[],
  on_progress: (progress: ImportUploadProgress) => void = () => undefined,
): Promise<{ item_ids: ItemID[] }> {
  if (source.files.length === 0) {
    throw new Error('这个文件夹里没有可导入的文件')
  }

  const created_item_ids: ItemID[] = []
  const uploaded_file_ids: FileID[] = []
  const total = source.files.length

  try {
    if (source.kind === 'file') {
      const saved = await save_file_as_item(
        source.files[0].file,
        tags,
        uploaded_file_ids,
      )
      created_item_ids.push(saved.item.id)
      on_progress({ done: 1, total })
      return { item_ids: created_item_ids }
    }

    const saved_files: SavedFile[] = []
    for (let index = 0; index < source.files.length; index += 1) {
      const saved = await save_file_as_item(
        source.files[index].file,
        tags,
        uploaded_file_ids,
      )
      saved_files.push(saved)
      created_item_ids.push(saved.item.id)
      on_progress({ done: index + 1, total })
    }

    const cover_source = saved_files.find(saved => saved.item.cover !== null)
      ?? saved_files[0]
    const parent = await requestAction('addItem', {
      title: source.name,
      tags,
      attributes: {},
      cover: cover_source.item.cover,
      cover_width: cover_source.item.cover_width,
      cover_height: cover_source.item.cover_height,
      original: saved_files.map(saved => saved.item.id),
      parent: null,
      release_date: null,
    })
    created_item_ids.push(parent.id)
    return { item_ids: created_item_ids }
  } catch (error) {
    await cleanup_partial_import(created_item_ids, uploaded_file_ids)
    throw error
  }
}
