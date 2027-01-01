import type { BlobService } from './blob-service'
import { trackThumbnail, thumbnailWritesPaused } from './backup'
import { BlobStorageBlockedError } from './blob-health'
import { with_v3_transaction, type V3Database } from './db'
import type { ItemCover } from '../shared/item'
import { ImageQueueFullError, ImageWorkerUnavailableError } from './image-processing/errors'
import type { ImageService } from './image-processing/types'

export const V3_THUMBNAIL_SIZES = [96, 384, 800, 1440] as const
export type V3ThumbnailSize = typeof V3_THUMBNAIL_SIZES[number]

const RETRY_DELAY_MS = 30_000
const MAX_FAILURES = 4096
type ThumbnailCache = {
  in_flight: Map<string, Promise<ItemCover | null>>
  retry_after: Map<string, number>
}
let caches = new WeakMap<V3Database, ThumbnailCache>()

export function get_thumbnail_sizes(): readonly number[] {
  return V3_THUMBNAIL_SIZES
}

type ImageBlobRow = {
  id: string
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

export async function ensure_image_thumbnail(
  db: V3Database,
  blobs: BlobService,
  image_service: ImageService,
  image_id: number,
  size: V3ThumbnailSize = 384,
): Promise<ItemCover | null> {
  blobs.health.assert_available()
  const image = get_image_row(db, image_id)
  if (image === null) return null
  let cache = caches.get(db)
  if (cache === undefined) {
    cache = { in_flight: new Map(), retry_after: new Map() }
    caches.set(db, cache)
  }
  const { in_flight, retry_after } = cache
  const key = `${image_id}:${image.id}:${size}`
  const existing_promise = in_flight.get(key)
  if (existing_promise !== undefined) return existing_promise
  if ((retry_after.get(key) ?? 0) > Date.now()) return null
  retry_after.delete(key)

  const promise = trackThumbnail(db, () =>
    generate_if_missing(db, blobs, image_service, image_id, size, image),
  ).catch(error => {
    // Queue pressure has its own retry protocol. A Pack fault is never a
    // negative cache hit: readers must still see the storage blockade.
    if (error instanceof BlobStorageBlockedError
      || error instanceof ImageQueueFullError
      || error instanceof ImageWorkerUnavailableError) throw error
    blobs.health.assert_available()
    console.warn(`缩略图生成失败: image_id=${image_id}, blob_id=${image.id}, size=${size}`, error)
    if (retry_after.size >= MAX_FAILURES) retry_after.delete(retry_after.keys().next().value!)
    retry_after.set(key, Date.now() + RETRY_DELAY_MS)
    return null
  })
  in_flight.set(key, promise)
  try {
    return await promise
  } finally {
    in_flight.delete(key)
  }
}

async function generate_if_missing(
  db: V3Database,
  blobs: BlobService,
  image_service: ImageService,
  image_id: number,
  size: V3ThumbnailSize,
  image: ImageBlobRow,
): Promise<ItemCover | null> {
  const existing = db.prepare(`
    SELECT image_id, blob_id, width, height FROM item_thumbnails
    WHERE image_id = ? AND size = ?
  `)
  const cached = existing.get(image_id, size) as ItemCover | undefined
  if (cached !== undefined) return cached
  if (thumbnailWritesPaused(db)) return null

  const release = blobs.pin(image.id)
  let rendered: { data: Buffer; width: number; height: number }
  try {
    const source = await blobs.image_source(image.id)
    if (source === null) throw new Error(`blob file not found: ${image.id}`)
    rendered = await image_service.render_thumbnail({
      ...source,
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
  if (get_image_row(db, image_id)?.id !== image.id) return null
  const meta = await blobs.write_bytes(rendered.data, {
    mime: 'image/avif',
    width: rendered.width,
    height: rendered.height,
  }, 'thumbnail')
  return with_v3_transaction(db, () => {
    // The Item can be deleted or replaced during either asynchronous step.
    if (get_image_row(db, image_id)?.id !== image.id) return null
    db.prepare(`
      INSERT INTO item_thumbnails(image_id, size, blob_id, width, height, create_date)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(image_id, size) DO NOTHING
    `).run(image_id, size, meta.id, rendered.width, rendered.height, Date.now())
    return (existing.get(image_id, size) as ItemCover | undefined) ?? null
  })
}

export function delete_thumbnail_inflight_cache_for_tests(): void {
  caches = new WeakMap()
}
