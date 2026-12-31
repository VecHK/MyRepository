import crypto from 'node:crypto'
import path from 'node:path'
import sharp from 'sharp'
import type { BlobMeta } from '../shared/item'

// Keep metadata reads in the main process from retaining decoded image data.
sharp.cache(false)

const SHA256_RE = /^[0-9a-f]{64}$/

export function is_blob_id(value: string): boolean {
  return SHA256_RE.test(value)
}

export async function sha256_buffer(data: Uint8Array): Promise<string> {
  const hash = crypto.createHash('sha256')
  hash.update(data)
  return hash.digest('hex')
}

export async function sha256_stream(stream: NodeJS.ReadableStream): Promise<string> {
  const hash = crypto.createHash('sha256')
  for await (const chunk of stream) {
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

const IMAGE_MIME_BY_FORMAT: Record<string, string> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  heif: 'image/heif',
}

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
}

export function mime_from_filename(filename: string): string {
  return MIME_BY_EXTENSION[path.extname(filename).toLowerCase()] ?? 'application/octet-stream'
}

async function image_blob_metadata_from(
  source: Uint8Array | string,
): Promise<{ mime: string, width: number, height: number }> {
  const meta = await sharp(source, { failOn: 'error' }).metadata()
  // libvips reports AVIF as HEIF containers; `compression: 'av1'` distinguishes
  // AVIF from HEIC so the served Content-Type is image/avif.
  const is_avif = meta.format === 'heif' && meta.compression === 'av1'
  const format = is_avif
    ? 'image/avif'
    : meta.format === undefined
      ? undefined
      : IMAGE_MIME_BY_FORMAT[meta.format]
  if (format === undefined || meta.width === undefined || meta.height === undefined) {
    throw new Error('无法识别图片格式或尺寸')
  }
  const swap = (meta.orientation ?? 0) >= 5
  const width = swap ? meta.height : meta.width
  const height = swap ? meta.width : meta.height
  if (width <= 0 || height <= 0) {
    throw new Error('图片尺寸非法')
  }
  return { mime: format, width, height }
}

export async function image_blob_metadata(bytes: Uint8Array): Promise<{ mime: string, width: number, height: number }> {
  return image_blob_metadata_from(bytes)
}

async function blob_metadata_for_source(
  source: Uint8Array | string,
  filename: string,
): Promise<Pick<BlobMeta, 'mime' | 'width' | 'height'>> {
  const guessed = mime_from_filename(filename)
  // Probe content first. Local imports use an opaque FileID as the filename,
  // uploads may omit a filename or use extensions outside the MIME table
  // (for example .jfif), and content addressing should not make MIME and image
  // dimensions depend on how the first upload happened to be named.
  try {
    return await image_blob_metadata_from(source)
  } catch {
    // Fall through to extension-based MIME for non-images or unreadable
    // images; an archive role 'image' will fail its own image validation later.
  }
  return { mime: guessed, width: null, height: null }
}

export async function blob_metadata_for_file(
  bytes: Uint8Array,
  filename: string,
): Promise<Pick<BlobMeta, 'mime' | 'width' | 'height'>> {
  return blob_metadata_for_source(bytes, filename)
}

export async function blob_metadata_for_path(
  file_path: string,
  filename: string,
): Promise<Pick<BlobMeta, 'mime' | 'width' | 'height'>> {
  return blob_metadata_for_source(file_path, filename)
}
