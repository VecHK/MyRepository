import { Executor } from 'vait'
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

export const TAR_DOWNLOAD_CONCURRENCY_TICKS = [1, 2, 3, 5, 7, 11, 13, 17, 19, 23] as const
export const DEFAULT_TAR_DOWNLOAD_CONCURRENCY = 1

export type TarDownloadPhase = 'collecting' | 'downloading' | 'packing' | 'done'

export type TarDownloadProgress = {
  phase: TarDownloadPhase
  completed: number
  total: number
}

export type TarDownloadTask = {
  promise: Promise<void>
  cancel: () => void
  set_concurrency: (concurrency: number) => void
}

export type TarDownloadOptions = {
  concurrency?: number
  on_progress?: (progress: TarDownloadProgress) => void
}

const downloading_tar_items = new Set<ItemID>()

function normalize_concurrency(concurrency: number): number {
  return Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : 1
}

function tar_download_aborted_error(): Error {
  const error = new Error('下载已取消')
  error.name = 'AbortError'
  return error
}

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

export function start_download_item_as_tar(
  item: Item,
  options: TarDownloadOptions = {},
): TarDownloadTask | null {
  if (
    !Array.isArray(item.original) ||
    item.original.length === 0 ||
    downloading_tar_items.has(item.id)
  ) {
    return null
  }

  downloading_tar_items.add(item.id)

  const abort_controller = new AbortController()
  const { signal } = abort_controller
  const execute = Executor({
    capacity: normalize_concurrency(
      options.concurrency ?? DEFAULT_TAR_DOWNLOAD_CONCURRENCY,
    ),
  })
  let cancelled = false
  let finished = false

  function throw_if_cancelled() {
    if (signal.aborted) {
      throw tar_download_aborted_error()
    }
  }

  async function run(): Promise<void> {
    let completed = 0
    let total = 0

    function report(phase: TarDownloadPhase) {
      if (!cancelled) {
        options.on_progress?.({ phase, completed, total })
      }
    }

    try {
      report('collecting')
      const entries = await collect_download_entries(item, async ids => {
        throw_if_cancelled()
        const children = await load_items(ids)
        throw_if_cancelled()
        return children
      })
      throw_if_cancelled()
      if (entries.length === 0) {
        throw new Error('没有可下载的文件')
      }

      total = entries.length
      report('downloading')

      const used_names = new Set<string>()
      const names = entries.map(entry => (
        make_unique_file_name(entry.title, entry.file_id, used_names)
      ))
      const data_list: Blob[] = []

      await Promise.all(entries.map((entry, index) => execute(async () => {
        throw_if_cancelled()
        const response = await fetch(fileId2Url(entry.file_id), { signal })
        if (!response.ok) {
          throw new Error(`文件下载失败: ${entry.file_id}`)
        }
        const data = await response.blob()
        throw_if_cancelled()
        data_list[index] = data
        completed += 1
        report('downloading')
      })))

      throw_if_cancelled()
      report('packing')
      const tar_entries: TarEntry[] = entries.map((entry, index) => ({
        name: names[index],
        data: data_list[index],
        birth_time: entry.birth_time,
        mtime: entry.mtime,
      }))
      const blob = create_tar(tar_entries)
      throw_if_cancelled()
      trigger_blob_download(blob, make_tar_name(item.title))
      report('done')
    } catch (error) {
      if (!cancelled) {
        abort_controller.abort()
        console.error('下载 tar 失败', error)
        throw error
      }
    } finally {
      finished = true
      downloading_tar_items.delete(item.id)
    }
  }

  const promise = run()
  return {
    promise,
    cancel() {
      if (finished || cancelled) {
        return
      }
      cancelled = true
      abort_controller.abort()
    },
    set_concurrency(concurrency: number) {
      if (finished || cancelled) {
        return
      }
      execute.setCapacity(normalize_concurrency(concurrency))
    },
  }
}
