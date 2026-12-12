import { useEffect, useState } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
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

const face_cache = new Map<string, Promise<BookFaces>>()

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
): string | null {
  if (rect === null || rect.width <= 0 || rect.height <= 0) {
    return null
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(rect.width * scale_x))
  canvas.height = Math.max(1, Math.round(rect.height * scale_y))
  const context = canvas.getContext('2d')
  if (context === null) {
    return null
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
  return canvas.toDataURL('image/jpeg', 0.9)
}

function fallback_ratio(item: Item): number {
  const child_count = Array.isArray(item.original) ? item.original.length : 0
  return Math.min(0.12, Math.max(0.045, 0.045 + child_count * 0.0008))
}

async function load_book_faces(
  item: Item,
  config: BookTextureConfig,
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
  const rects = getTextureCropRects(config)
  const scale_x = image.naturalWidth / config.image_width
  const scale_y = image.naturalHeight / config.image_height
  return {
    front: crop_image(image, rects.front, scale_x, scale_y),
    spine: crop_image(image, rects.spine, scale_x, scale_y),
    back: crop_image(image, rects.back, scale_x, scale_y),
    face_ratio: (config.face_width * config.image_width) / config.image_height,
    spine_ratio: (config.spine_width * config.image_width) / config.image_height,
  }
}

export function useBookFaces(
  item: Item,
  config: BookTextureConfig | null,
): {
  faces: BookFaces | null
  loading: boolean
  error: unknown
} {
  const [faces, setFaces] = useState<BookFaces | null>(null)
  const [loading, setLoading] = useState(config !== null)
  const [error, setError] = useState<unknown>(null)
  const cache_key = config === null ? null : JSON.stringify(config)

  useEffect(() => {
    if (config === null || cache_key === null) {
      setFaces(null)
      setLoading(false)
      return
    }

    let active = true
    setLoading(true)
    setError(null)

    let promise = face_cache.get(cache_key)
    if (promise === undefined) {
      promise = load_book_faces(item, config)
      face_cache.set(cache_key, promise)
      promise.catch(() => {
        face_cache.delete(cache_key)
      })
    }

    promise.then(result => {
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
    }
  }, [cache_key, config, item])

  return { faces, loading, error }
}
