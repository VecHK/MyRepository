import type { BookCropParams, BookDirection } from '../../shared/book-texture'
import type { FileID } from '../../shared/file-id'
import type { GenerateBookTextureResult } from '../utils/generate-book-texture'

export type ThumbnailRenderInput = {
  source_path: string
  source_width: number
  source_height: number
  size: number
}

export type ThumbnailRenderResult = {
  data: Buffer
  width: number
  height: number
}

export type BookTextureRenderSource = {
  file_id: FileID
  source_path: string
  crop: {
    x: number
    y: number
    width: number
    height: number
  }
}

export type BookTextureRenderInput = {
  mode: 'complete' | 'spine-no-back' | 'custom-spine' | 'no-spine'
  direction: BookDirection
  sources: BookTextureRenderSource[]
  crop?: BookCropParams
}

export type GeneratedBookTextureFile = {
  file_id: string
  data: Buffer
  width: number
  height: number
}

export type BookTextureRenderOutput = {
  result: GenerateBookTextureResult
  files: GeneratedBookTextureFile[]
}

export interface ImageService {
  render_thumbnail(input: ThumbnailRenderInput): Promise<ThumbnailRenderResult>
  render_book_texture(input: BookTextureRenderInput): Promise<BookTextureRenderOutput>
}
