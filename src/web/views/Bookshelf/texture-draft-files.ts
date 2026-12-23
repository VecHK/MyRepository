import type { FileID } from '../../../shared/file-id'
import type { BlobMeta } from '../../../shared/item'
import { baseURL } from 'web/utils/request'
import type { SpineDesign, SpineLayer } from './book-texture'

type LocalImage = { file: File; upload?: Promise<FileID> }

async function uploadOriginal(file: File): Promise<FileID> {
  const form = new FormData()
  form.append('file', file, file.name)
  const response = await fetch(baseURL`blobs`, { method: 'POST', body: form })
  if (!response.ok) throw new Error(`上传 ${file.name} 失败（${response.status}）`)
  const meta: BlobMeta = await response.json()
  if (!meta.id) throw new Error(`无法读取 ${file.name} 的 Blob ID`)
  return meta.id as FileID
}

// Object URLs also identify local sources in undo/redo snapshots. Only resolve
// files used in the final edit, and keep successful uploads across save retries.
export class TextureDraftFiles {
  private readonly images = new Map<string, LocalImage>()

  add(file: File) {
    const url = URL.createObjectURL(file)
    this.images.set(url, { file })
    return url
  }

  release(url: string) {
    if (this.images.delete(url)) URL.revokeObjectURL(url)
  }

  dispose() {
    for (const url of this.images.keys()) this.release(url)
  }

  async resolve(fileId: string): Promise<FileID> {
    if (!fileId.startsWith('blob:')) return fileId as FileID
    const image = this.images.get(fileId)
    if (!image) throw new Error('本地图片已失效，请重新选择')
    image.upload ??= uploadOriginal(image.file).catch(error => {
      image.upload = undefined
      throw error
    })
    return image.upload
  }

  async resolveSpine(design: SpineDesign): Promise<SpineDesign> {
    const layers: SpineLayer[] = []
    for (const layer of design.layers) {
      if (layer.kind === 'text') {
        layers.push(layer)
      } else {
        const file_id = await this.resolve(layer.source.file_id)
        layers.push({ ...layer, source: { ...layer.source, file_id } })
      }
    }
    return { ...design, layers }
  }
}
