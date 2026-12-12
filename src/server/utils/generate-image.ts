import sharp from 'sharp'

sharp.cache(false)

export function getThumbTargetSize(
  width: number,
  height: number,
  thumb_size: number,
): { width: number, height: number } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(thumb_size) ||
    thumb_size <= 0
  ) {
    throw new Error('图片尺寸或 thumb_size 非法')
  }

  const shortest_side = Math.min(width, height)
  const scale = Math.min(1, thumb_size / shortest_side)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export async function generateThumb({
  source_image_path,
  thumb_image_path,
  thumb_size = 300,
}: {
  source_image_path: string
  thumb_image_path: string
  thumb_size?: number
}) {
  const sharp_p = sharp(source_image_path)
  const metadata = await sharp_p.metadata()
  const normalized = sizeNormalize(metadata)

  if (normalized.width === undefined || normalized.height === undefined) {
    sharp_p.destroy()
    throw new Error('无法读取图片尺寸')
  }

  const target = getThumbTargetSize(
    normalized.width,
    normalized.height,
    thumb_size,
  )

  await sharp_p
    .rotate()
    .flatten({ background: '#FFFFFF' })
    .resize(target.width, target.height)
    .avif({
      quality: 40,
      effort: 8,
    })
    .toFile(thumb_image_path)

  sharp_p.destroy()

  return thumb_image_path
}

export type ImageDimession = {
  orientation: number | undefined
  width: number | undefined
  height: number | undefined
}

// ref: https://sharp.pixelplumbing.com/api-input#metadata
export function sizeNormalize({ width, height, orientation }: sharp.Metadata): ImageDimession {
  return (orientation || 0) >= 5
    ? { orientation, width: height, height: width }
    : { orientation, width, height }
}

export async function getImageDimession(filePath: string) {
  const meta = await sharp(filePath).metadata()
  return sizeNormalize(meta)
}
