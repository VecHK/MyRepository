import { useEffect, useState } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import { getPageDirection, type PageDirection } from 'web/utils/page-direction'
import {
  getBookTexture,
  getTextureCropRects,
  type BookTextureConfig,
} from './book-texture'

function load_image(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

function canvas_to_blob_url(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob === null) {
        reject(new Error('无法创建正面封面'))
      } else {
        resolve(URL.createObjectURL(blob))
      }
    }, 'image/jpeg', 0.9)
  })
}

async function crop_front_cover(
  config: BookTextureConfig,
  direction: PageDirection,
): Promise<string | null> {
  if (config.mode === 'no-spine') {
    return fileId2Url(config.front_file_id)
  }

  const rect = getTextureCropRects(config, direction).front
  if (rect === null || rect.width <= 0 || rect.height <= 0) {
    return null
  }

  const image = await load_image(fileId2Url(config.composite_file_id))
  const scale_x = image.naturalWidth / config.image_width
  const scale_y = image.naturalHeight / config.image_height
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
  return canvas_to_blob_url(canvas)
}

export function useBookFrontCover(item: Item): string | null {
  const config = getBookTexture(item)
  const direction = getPageDirection(item) ?? 'rtl'
  const cache_key = config === null
    ? null
    : `${direction}:${JSON.stringify(config)}`
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    setUrl(null)
    if (config === null || cache_key === null) {
      return
    }

    let active = true
    let created_url: string | null = null
    crop_front_cover(config, direction).then(next_url => {
      if (next_url === null) {
        return
      }
      if (!active) {
        if (next_url.startsWith('blob:')) {
          URL.revokeObjectURL(next_url)
        }
        return
      }
      created_url = next_url
      setUrl(next_url)
    }).catch(error => {
      console.error('load book front cover failed', error)
    })

    return () => {
      active = false
      if (created_url !== null && created_url.startsWith('blob:')) {
        URL.revokeObjectURL(created_url)
      }
    }
  }, [item.id, direction, cache_key])

  return url
}
