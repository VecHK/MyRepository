const RGBA_CHANNEL_COUNT = 4
const ANALYSIS_MAX_SIZE = 96
const MIN_ALPHA = 16
const MIN_VALUE = 40
const MIN_CHROMA = 28
const MIN_SATURATION = 0.16
const COLOR_PIXEL_RATIO = 0.015

export function isColorPixelData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): boolean {
  if (width <= 0 || height <= 0 || data.length < width * height * RGBA_CHANNEL_COUNT) {
    return false
  }

  let opaque = 0
  let colorful = 0
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4
    const alpha = data[offset + 3]
    if (alpha < MIN_ALPHA) {
      continue
    }
    opaque += 1

    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const max = Math.max(r, g, b)
    if (max < MIN_VALUE) {
      continue
    }
    const min = Math.min(r, g, b)
    const chroma = max - min
    if (chroma <= MIN_CHROMA) {
      continue
    }
    if (chroma / max > MIN_SATURATION) {
      colorful += 1
    }
  }

  return opaque > 0 && colorful / opaque > COLOR_PIXEL_RATIO
}

export function detectColorPage(image: HTMLImageElement): boolean {
  try {
    const natural_width = image.naturalWidth
    const natural_height = image.naturalHeight
    if (natural_width <= 0 || natural_height <= 0) {
      return true
    }

    const scale = Math.min(
      1,
      ANALYSIS_MAX_SIZE / Math.max(natural_width, natural_height),
    )
    const width = Math.max(1, Math.round(natural_width * scale))
    const height = Math.max(1, Math.round(natural_height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (context === null) {
      return true
    }
    context.drawImage(image, 0, 0, width, height)
    const data = context.getImageData(0, 0, width, height).data
    return isColorPixelData(data, width, height)
  } catch {
    // 跨域或读取失败时保持原图，宁可不用配色也不要错误染色
    return true
  }
}
