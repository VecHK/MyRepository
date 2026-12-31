import sharp from 'sharp'

import type { FileID } from '../../shared/file-id'
import { getThumbTargetSize } from '../utils/generate-image'
import {
  generateBookTexture,
  type GenerateBookTextureResult,
} from '../utils/generate-book-texture'
import {
  runSharpOperationDirectly,
  type SharpOperationRunner,
} from '../utils/sharp-operation'
import type {
  BookTextureRenderInput,
  BookTextureRenderOutput,
  GeneratedBookTextureFile,
  ImageService,
  ThumbnailRenderInput,
  ThumbnailRenderResult,
} from './types'

const THUMBNAIL_QUALITY = 40
const THUMBNAIL_EFFORT = 8

function collect_texture_refs(
  value: unknown,
  refs: Map<string, { width: number; height: number }>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collect_texture_refs(item, refs)
    return
  }
  if (value === null || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if (
    typeof record.file_id === 'string'
    && typeof record.width === 'number'
    && typeof record.height === 'number'
  ) {
    refs.set(record.file_id, { width: record.width, height: record.height })
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === 'file_id') continue
    collect_texture_refs(child, refs)
  }
}

export class LocalSharpImageService implements ImageService {
  private readonly runSharpOperation: SharpOperationRunner

  constructor(options: { runSharpOperation?: SharpOperationRunner } = {}) {
    this.runSharpOperation = options.runSharpOperation ?? runSharpOperationDirectly
  }

  async render_thumbnail(input: ThumbnailRenderInput): Promise<ThumbnailRenderResult> {
    const target = getThumbTargetSize(input.source_width, input.source_height, input.size)
    const source = input.source_bytes ?? input.source_path
    if (source === undefined) throw new Error('缺少缩略图源图')
    const data = await this.runSharpOperation(() => sharp(source)
      .rotate()
      .flatten({ background: '#FFFFFF' })
      .resize(target.width, target.height)
      .avif({ quality: THUMBNAIL_QUALITY, effort: THUMBNAIL_EFFORT })
      .toBuffer())
    return { data, width: target.width, height: target.height }
  }

  async render_book_texture(input: BookTextureRenderInput): Promise<BookTextureRenderOutput> {
    const pathByFileId = new Map<string, string>(
      input.sources.flatMap(source => source.source_path === undefined
        ? []
        : [[String(source.file_id), source.source_path] as const]),
    )
    const bytesByFileId = new Map<string, Buffer>(
      input.sources.flatMap(source => source.source_bytes === undefined
        ? []
        : [[String(source.file_id), source.source_bytes] as const]),
    )
    const generated = new Map<string, Buffer>()
    let fileNumber = 0
    const store = {
      getFilePath: async (file_id: FileID): Promise<string> => {
        const filePath = pathByFileId.get(String(file_id))
        if (filePath === undefined) throw new Error(`无法读取源图: ${String(file_id)}`)
        return filePath
      },
      getFileBytes: async (file_id: FileID): Promise<Buffer | undefined> => {
        return bytesByFileId.get(String(file_id))
      },
      requestFileNumber: async (): Promise<number> => {
        fileNumber += 1
        return fileNumber
      },
      saveFile: async (file_id: FileID, buffer: Buffer): Promise<void> => {
        generated.set(String(file_id), buffer)
      },
    }

    const result: GenerateBookTextureResult = await generateBookTexture(store, {
      mode: input.mode,
      direction: input.direction,
      sources: input.sources.map(source => ({
        file_id: source.file_id,
        crop: source.crop,
      })),
      ...(input.crop === undefined ? {} : { crop: input.crop }),
    }, { runSharpOperation: this.runSharpOperation })

    const refs = new Map<string, { width: number; height: number }>()
    collect_texture_refs(result.assets, refs)
    const files: GeneratedBookTextureFile[] = []
    for (const [fileId, data] of generated) {
      const ref = refs.get(fileId)
      if (ref === undefined) throw new Error(`生成的图片缺少尺寸信息: ${fileId}`)
      files.push({ file_id: fileId, data, width: ref.width, height: ref.height })
    }
    return { result, files }
  }
}

export function create_local_sharp_image_service(
  options: { runSharpOperation?: SharpOperationRunner } = {},
): ImageService {
  return new LocalSharpImageService(options)
}
