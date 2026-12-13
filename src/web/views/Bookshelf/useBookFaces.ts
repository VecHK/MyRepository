import { useEffect, useState } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import type { PageDirection } from 'web/utils/page-direction'
import {
  getTextureCropRects,
  type BookCropRect,
  type BookTextureConfig,
} from './book-texture'

export type BookFaces = {
  front: string | null
  spine: string | null
  back: string | null
  face_ratio: number
  spine_ratio: number
}

type FaceCacheEntry = {
  promise: Promise<BookFaces>
  refs: number
}

const face_cache = new Map<string, FaceCacheEntry>()

function revoke_faces(faces: BookFaces): void {
  for (const url of [faces.front, faces.spine, faces.back]) {
    if (url !== null && url.startsWith('blob:')) {
      URL.revokeObjectURL(url)
    }
  }
}

function load_image(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

function crop_image(
  image: HTMLImageElement,
  rect: BookCropRect | null,
  scale_x: number,
  scale_y: number,
): Promise<string | null> {
  if (rect === null || rect.width <= 0 || rect.height <= 0) {
    return Promise.resolve(null)
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(rect.width * scale_x))
  canvas.height = Math.max(1, Math.round(rect.height * scale_y))
  const context = canvas.getContext('2d')
  if (context === null) {
    return Promise.resolve(null)
  }
  context.drawImage(
    image,
    rect.x * scale_x,
    rect.y * scale_y,
    rect.width * scale_x,
    rect.height * scale_y,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(blob => {
        if (blob === null) {
          resolve(null)
        } else {
          resolve(URL.createObjectURL(blob))
        }
      }, 'image/jpeg', 0.9)
    } catch (error) {
      reject(error)
    }
  })
}

function fallback_ratio(item: Item): number {
  const child_count = Array.isArray(item.original) ? item.original.length : 0
  return Math.min(0.12, Math.max(0.045, 0.045 + child_count * 0.0008))
}

async function load_book_faces(
  item: Item,
  config: BookTextureConfig,
  direction: PageDirection,
): Promise<BookFaces> {
  if (config.mode === 'no-spine') {
    const front_image = await load_image(fileId2Url(config.front_file_id))
    const back = config.back_file_id === null
      ? null
      : fileId2Url(config.back_file_id)
    return {
      front: fileId2Url(config.front_file_id),
      spine: null,
      back,
      face_ratio: front_image.naturalWidth / front_image.naturalHeight,
      spine_ratio: fallback_ratio(item),
    }
  }

  const image = await load_image(fileId2Url(config.composite_file_id))
  const rects = getTextureCropRects(config, direction)
  const scale_x = image.naturalWidth / config.image_width
  const scale_y = image.naturalHeight / config.image_height
  const [front, spine, back] = await Promise.all([
    crop_image(image, rects.front, scale_x, scale_y),
    crop_image(image, rects.spine, scale_x, scale_y),
    crop_image(image, rects.back, scale_x, scale_y),
  ])
  return {
    front,
    spine,
    back,
    face_ratio: (config.face_width * config.image_width) / config.image_height,
    spine_ratio: (config.spine_width * config.image_width) / config.image_height,
  }
}

export function useBookFaces(
  item: Item,
  config: BookTextureConfig | null,
  direction: PageDirection,
): {
  faces: BookFaces | null
  loading: boolean
  error: unknown
} {
  const [faces, setFaces] = useState<BookFaces | null>(null)
  const [loading, setLoading] = useState(config !== null)
  const [error, setError] = useState<unknown>(null)
  const cache_key = config === null
    ? null
    : `${item.id}:${direction}:${JSON.stringify(config)}`

  useEffect(() => {
    if (config === null || cache_key === null) {
      setFaces(null)
      setLoading(false)
      return
    }

    let active = true
    let entry = face_cache.get(cache_key)
    if (entry === undefined) {
      entry = {
        promise: load_book_faces(item, config, direction),
        refs: 0,
      }
      face_cache.set(cache_key, entry)
      entry.promise.catch(() => {
        if (face_cache.get(cache_key) === entry) {
          face_cache.delete(cache_key)
        }
      })
    }
    entry.refs += 1
    const acquired_entry = entry

    setLoading(true)
    setError(null)

    acquired_entry.promise.then(result => {
      if (active) {
        setFaces(result)
        setLoading(false)
      }
    }).catch(reason => {
      if (active) {
        setError(reason)
        setFaces(null)
        setLoading(false)
      }
    })

    return () => {
      active = false
      acquired_entry.refs -= 1
      if (acquired_entry.refs <= 0) {
        if (face_cache.get(cache_key) === acquired_entry) {
          face_cache.delete(cache_key)
        }
        acquired_entry.promise.then(revoke_faces).catch(() => {
          // 加载失败的 entry 没有需要释放的 blob URL
        })
      }
    }
  }, [cache_key])

  return { faces, loading, error }
}
