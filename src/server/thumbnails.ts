import type { BlobStore } from './blob-store'
import { with_v3_transaction, type V3Database } from './db'
import type { ItemCover } from '../shared/item'
import type { ImageService } from './image-processing/types'

export const V3_THUMBNAIL_SIZES = [96, 384, 800, 1440] as const
export type V3ThumbnailSize = typeof V3_THUMBNAIL_SIZES[number]

const in_flight = new Map<string, Promise<ItemCover | null>>()

export function get_thumbnail_sizes(): readonly number[] {
  return V3_THUMBNAIL_SIZES
}

type ImageBlobRow = {
  id: string
  width: number
  height: number
}

type ThumbnailRow = {
  blob_id: string
  width: number
  height: number
}

function get_image_row(db: V3Database, image_id: number): ImageBlobRow | null {
  const row = db.prepare(`
    SELECT b.id AS id, b.width AS width, b.height AS height
    FROM items i JOIN blobs b ON b.id = i.blob_id
    WHERE i.id = ? AND i.role = 'image'
  `).get(image_id) as ImageBlobRow | undefined
  return row ?? null
}

function ensure_blob_row(
  db: V3Database,
  meta: { id: string, size: number, mime: string, width: number | null, height: number | null },
): void {
  db.prepare(`
    INSERT OR IGNORE INTO blobs(id, size, mime, width, height, create_date)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(meta.id, meta.size, meta.mime, meta.width, meta.height, Date.now())
}

export async function ensure_image_thumbnail(
  db: V3Database,
  blob_store: BlobStore,
  image_service: ImageService,
  image_id: number,
  size: V3ThumbnailSize = 384,
): Promise<ItemCover | null> {
  const key = `${blob_store.config.blob_storage_path}\u0000${image_id}\u0000${size}`
  const existing_promise = in_flight.get(key)
  if (existing_promise !== undefined) {
    return existing_promise
  }
  const promise = generate_if_missing(db, blob_store, image_service, image_id, size)
  in_flight.set(key, promise)
  try {
    return await promise
  } finally {
    in_flight.delete(key)
  }
}

async function generate_if_missing(
  db: V3Database,
  blob_store: BlobStore,
  image_service: ImageService,
  image_id: number,
  size: V3ThumbnailSize,
): Promise<ItemCover | null> {
  const image = get_image_row(db, image_id)
  if (image === null) {
    return null
  }
  const existing = db.prepare(`
    SELECT blob_id, width, height FROM item_thumbnails
    WHERE image_id = ? AND size = ?
  `).get(image_id, size) as ThumbnailRow | undefined
  if (existing !== undefined) {
    return {
      image_id: image_id as ItemCover['image_id'],
      blob_id: existing.blob_id,
      width: existing.width,
      height: existing.height,
    }
  }

  const release = blob_store.pin(image.id)
  let rendered: { data: Buffer; width: number; height: number }
  try {
    const source_path = await blob_store.resolve_path(image.id)
    if (source_path === null) throw new Error(`blob file not found: ${image.id}`)
    rendered = await image_service.render_thumbnail({
      source_path,
      source_width: image.width,
      source_height: image.height,
      size,
    })
  } finally {
    release()
  }
  if (
    !Number.isInteger(rendered.width)
    || rendered.width <= 0
    || !Number.isInteger(rendered.height)
    || rendered.height <= 0
  ) {
    throw new Error('缩略图尺寸无效')
  }
  const meta = await blob_store.write_bytes(rendered.data, {
    mime: 'image/avif',
    width: rendered.width,
    height: rendered.height,
  }, 'thumbnail')
  with_v3_transaction(db, () => {
    ensure_blob_row(db, meta)
    db.prepare(`
      INSERT OR IGNORE INTO item_thumbnails(image_id, size, blob_id, width, height, create_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(image_id, size, meta.id, rendered.width, rendered.height, Date.now())
  })

  return {
    image_id: image_id as ItemCover['image_id'],
    blob_id: meta.id,
    width: rendered.width,
    height: rendered.height,
  }
}

export function delete_thumbnail_inflight_cache_for_tests(): void {
  in_flight.clear()
}
