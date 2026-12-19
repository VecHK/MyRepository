import type { Item, ItemID } from 'server/core/Item'
import type { FileID } from 'server/core/File'

const MS_PER_SECOND = 1000

export type DownloadEntry = {
  file_id: FileID
  title: string
  birth_time: number
  mtime: number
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

export async function collect_download_entries(
  item: Item,
  load_items: (ids: ItemID[]) => Promise<Item[]>,
): Promise<DownloadEntry[]> {
  const entries: DownloadEntry[] = []
  const visited = new Set<ItemID>()

  async function visit(current: Item): Promise<void> {
    if (visited.has(current.id)) {
      return
    }
    visited.add(current.id)

    if (typeof current.original === 'string') {
      entries.push({
        file_id: current.original,
        title: current.title,
        birth_time: item_birth_time(current),
        mtime: item_mtime(current),
      })
      return
    }

    if (Array.isArray(current.original) && current.original.length > 0) {
      const children = await load_items(current.original)
      for (const child of children) {
        await visit(child)
      }
    }
  }

  await visit(item)
  return entries
}
