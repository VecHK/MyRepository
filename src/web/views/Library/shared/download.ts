import { parseRawItems } from 'server/core/Item'
import type { Item, ItemID, Item_raw } from 'server/core/Item'
import { fileId2Url, requestAction } from 'web/api/action'
import { collect_download_entries } from './download-entries'
import {
  make_tar_name,
  make_unique_file_name,
} from './download-filename'
import { create_tar, type TarEntry } from './tar'

const OBJECT_URL_REVOKE_DELAY_MS = 1000

export type DownloadLabel = '下载' | '下载为tar'

const downloading_tar_items = new Set<ItemID>()

export function get_download_label(item: Item): DownloadLabel | null {
  if (typeof item.original === 'string') {
    return '下载'
  }
  if (Array.isArray(item.original) && item.original.length > 0) {
    return '下载为tar'
  }
  return null
}

async function load_items(ids: ItemID[]): Promise<Item[]> {
  if (ids.length === 0) {
    return []
  }
  const raw_items = await requestAction('getItems', ids)
  return parseRawItems(raw_items as any as Item_raw[])
}

function trigger_link_download(url: string, filename: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

function trigger_blob_download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  trigger_link_download(url, filename)
  window.setTimeout(
      () => URL.revokeObjectURL(url),
      OBJECT_URL_REVOKE_DELAY_MS,
    )
}

export function download_single_item(item: Item): void {
  if (typeof item.original !== 'string') {
    return
  }
  const filename = make_unique_file_name(
    item.title,
    item.original,
    new Set(),
  )
  trigger_link_download(fileId2Url(item.original), filename)
}

export async function download_item_as_tar(item: Item): Promise<void> {
  if (
    !Array.isArray(item.original) ||
    item.original.length === 0 ||
    downloading_tar_items.has(item.id)
  ) {
    return
  }

  downloading_tar_items.add(item.id)
  try {
    const entries = await collect_download_entries(item, load_items)
    if (entries.length === 0) {
      throw new Error('没有可下载的文件')
    }

    const used_names = new Set<string>()
    const tar_entries: TarEntry[] = []

    for (const entry of entries) {
      const response = await fetch(fileId2Url(entry.file_id))
      if (!response.ok) {
        throw new Error(`文件下载失败: ${entry.file_id}`)
      }
      const data = await response.blob()
      tar_entries.push({
        name: make_unique_file_name(entry.title, entry.file_id, used_names),
        data,
        birth_time: entry.birth_time,
        mtime: entry.mtime,
      })
    }

    const blob = create_tar(tar_entries)
    trigger_blob_download(blob, make_tar_name(item.title))
  } catch (error) {
    console.error('下载 tar 失败', error)
    window.alert('下载失败')
  } finally {
    downloading_tar_items.delete(item.id)
  }
}
