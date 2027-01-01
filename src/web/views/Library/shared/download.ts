import { Executor } from 'vait'
import { parseRawItems } from '../../../../shared/item'
import type { Item, ItemID, Item_raw } from '../../../../shared/item'
import type { Tag } from '../../../../shared/tag'
import { blobUrl, requestAction } from 'web/api/action'
import {
  blob_file_extension,
  make_tar_name,
  make_unique_file_name,
} from './download-filename'
import { create_tar, type TarEntry } from './tar'
import {
  REPO_EXPORT_FILE_POOL_DIR,
  REPO_EXPORT_STRUCTURE_PATH,
  repo_export_file_path,
} from '../../../../shared/repo-export'
import {
  build_repo_export_structure,
  collect_export_tree,
  resolve_export_root,
} from './repo-export'

const OBJECT_URL_REVOKE_DELAY_MS = 1000

export type DownloadLabel = '下载' | '导出'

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
  const error = new Error('导出已取消')
  error.name = 'AbortError'
  return error
}

export function get_download_label(item: Item): DownloadLabel | null {
  if (item.role === 'entity') {
    return item.children.length > 0 ? '导出' : null
  }
  if (item.blob_id !== null) {
    return '下载'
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

async function load_all_tags(): Promise<Tag[]> {
  const tags: Tag[] = []
  let offset = 0
  while (true) {
    const page = await requestAction('searchTagPage', {
      query: '',
      offset,
      limit: 100,
    })
    tags.push(...page.tags)
    if (!page.has_more || page.tags.length === 0) {
      break
    }
    offset += page.tags.length
  }
  return tags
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
  if (item.blob_id === null) {
    return
  }
  const extension = blob_file_extension(item.blob?.mime)
  // `make_unique_file_name` reads the extension from its second argument.
  const file_name_hint = extension === ''
    ? item.blob_id
    : `${item.blob_id}.${extension}`
  const filename = make_unique_file_name(
    item.title,
    file_name_hint,
    new Set(),
  )
  trigger_link_download(blobUrl(item.blob_id), filename)
}

export function start_download_item_as_tar(
  item: Item,
  options: TarDownloadOptions = {},
): TarDownloadTask | null {
  if (
    item.role !== 'entity' ||
    item.children.length === 0 ||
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
      const root_item = await resolve_export_root(item, load_items)
      throw_if_cancelled()
      if (root_item.role !== 'entity' || root_item.children.length === 0) {
        throw new Error('根 Item 没有可导出的子Item')
      }
      const export_tags = await load_all_tags()
      throw_if_cancelled()
      const tree = await collect_export_tree(root_item, load_items, export_tags)
      throw_if_cancelled()
      if (tree.files.length === 0) {
        throw new Error('没有可导出的文件')
      }

      const exported_at = new Date()
      const structure = build_repo_export_structure({
        root: root_item,
        items: tree.items,
        tags: export_tags,
        exported_at: exported_at.toISOString(),
      })
      total = tree.files.length
      report('downloading')

      const data_list: Blob[] = []

      await Promise.all(tree.files.map((entry, index) => execute(async () => {
        throw_if_cancelled()
        const response = await fetch(blobUrl(entry.file_id), { signal })
        if (!response.ok) {
          throw new Error(`文件读取失败: ${entry.file_id}`)
        }
        const data = await response.blob()
        throw_if_cancelled()
        data_list[index] = data
        completed += 1
        report('downloading')
      })))

      throw_if_cancelled()
      report('packing')
      const exported_at_seconds = Math.floor(exported_at.getTime() / 1000)
      const tar_entries: TarEntry[] = [
        {
          name: REPO_EXPORT_STRUCTURE_PATH,
          data: new Blob([JSON.stringify(structure, null, 2)], {
            type: 'application/json',
          }),
          birth_time: exported_at_seconds,
          mtime: exported_at_seconds,
        },
        {
          name: `${REPO_EXPORT_FILE_POOL_DIR}/`,
          data: new Blob(),
          birth_time: exported_at_seconds,
          mtime: exported_at_seconds,
          kind: 'directory',
        },
        ...tree.files.map((entry, index) => ({
          name: repo_export_file_path(entry.file_id),
          data: data_list[index],
          birth_time: entry.birth_time,
          mtime: entry.mtime,
        })),
      ]
      const blob = create_tar(tar_entries)
      throw_if_cancelled()
      trigger_blob_download(blob, make_tar_name(root_item.title))
      report('done')
    } catch (error) {
      if (!cancelled) {
        abort_controller.abort()
        console.error('导出失败', error)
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
