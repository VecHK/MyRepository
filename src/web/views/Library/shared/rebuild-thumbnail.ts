import type { FileID } from 'server/core/File'
import type { Item, ItemID } from 'server/core/Item'
import { requestAction } from 'web/api/action'
import { DEFAULT_THUMBNAIL_SIZE } from '../../../../shared/image-constants'

export type ThumbnailItemUpdate = {
  id: ItemID
  cover: FileID
  cover_width: number
  cover_height: number
}

export async function rebuildThumbnail(
  item: Item,
): Promise<ThumbnailItemUpdate[]> {
  const chain: Item[] = [item]
  let source_item = item

  while (Array.isArray(source_item.original)) {
    if (source_item.original.length === 0) {
      throw new Error('item 没有可用于重建缩略图的文件')
    }
    const child = await requestAction('getItem', {
      item_id: source_item.original[0],
    })
    chain.push(child)
    source_item = child
  }

  if (source_item.original === null) {
    throw new Error('item 没有可用于重建缩略图的文件')
  }

  const { id, dimession } = await requestAction('generateThumb', {
    file_id: source_item.original,
    thumb_size: DEFAULT_THUMBNAIL_SIZE,
  })
  const cover_width = dimession.width ?? 0
  const cover_height = dimession.height ?? 0
  const updates: ThumbnailItemUpdate[] = []

  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const current = chain[index]
    await requestAction('updateItem', {
      id: current.id,
      data: {
        cover: id,
        cover_width,
        cover_height,
      },
    })
    updates.push({
      id: current.id,
      cover: id,
      cover_width,
      cover_height,
    })
  }

  return updates
}
