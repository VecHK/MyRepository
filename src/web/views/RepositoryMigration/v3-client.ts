import type { Attributes } from '../../../server/core/Attributes'

export type V3BlobMeta = {
  id: string
  size: number
  mime: string
  width: number | null
  height: number | null
}

export type V3Tag = {
  id: number
  title: string
}

export type V3ItemTags = {
  id: number
  tags: number[]
}

type V3ExplicitItemDates = {
  create_date: string
  update_date: string
  release_date: string | null
}

export type V3AddItemInput =
  | (V3ExplicitItemDates & {
    role: 'entity'
    kind: string
    title: string
    attributes: Attributes
    tags: number[]
    children?: number[]
  })
  | (V3ExplicitItemDates & {
    role: 'image' | 'file'
    blob_id: string
    title: string
    attributes: Attributes
    tags: number[]
  })

export type V3AddItemBatchingResult =
  | { ok: true; id: number }
  | { ok: false; status: number; message: string }

export type V3FileID2BlobInput = {
  file_id: string
  path: string
}

export type V3FileID2BlobResult =
  | { result: 'done'; file_id: string; path: string; blob: V3BlobMeta }
  | { result: 'failure'; cause: string }

export type V3MigrationTarget = {
  verify(): Promise<void>
  get_or_create_tag(name: string): Promise<V3Tag>
  upload_blob(file: Blob, filename: string): Promise<V3BlobMeta>
  add_item(payload: V3AddItemInput): Promise<{ id: number }>
  add_items_batching?(payloads: V3AddItemInput[]): Promise<V3AddItemBatchingResult[]>
  fileid2blob?(payloads: V3FileID2BlobInput[]): Promise<V3FileID2BlobResult[]>
  lock(): Promise<void>
  get_items(ids: number[]): Promise<V3ItemTags[]>
  update_in_lock(id: number, tags: number[]): Promise<void>
  unlock(): Promise<void>
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** Normalize user input into an http(s) base URL without a trailing slash. */
export function normalize_v3_repository_url(value: string): string {
  const raw = value.trim()
  if (raw === '') throw new Error('请输入 v3 repository API 地址')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`)
  } catch {
    throw new Error('v3 repository API 地址不是有效的 URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('v3 repository API 地址只支持 http:// 或 https://')
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('v3 repository API 地址不能包含用户名或密码')
  }
  if (url.search !== '' || url.hash !== '') {
    throw new Error('v3 repository API 地址不能带查询参数或 hash')
  }
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${path}`
}

function error_text(body: unknown, status: number): string {
  if (body !== null && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') {
    return (body as { message: string }).message
  }
  if (typeof body === 'string' && body.length > 0) return body
  return `HTTP ${status}`
}

/**
 * Browser-side client for the current master v3 repository HTTP API.
 *
 * v3 returns bare JSON responses (not the v2 `{ status, body }` wrapper).
 * Only the actions needed by v2→v3 migration are exposed.
 */
export class V3MigrationClient implements V3MigrationTarget {
  readonly base_url: string
  private readonly fetcher: FetchLike

  constructor(base_url: string, fetcher?: FetchLike) {
    this.base_url = normalize_v3_repository_url(base_url)
    this.fetcher = fetcher ?? ((input, init) => fetch(input, init))
  }

  private endpoint(path: string): string {
    return `${this.base_url}/${path}`
  }

  private async request_json(action: string, payload: unknown): Promise<unknown> {
    const response = await this.fetcher(this.endpoint('action'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload === undefined ? { action } : { action, payload }),
    })
    const text = await response.text()
    let body: unknown = text
    try {
      body = text === '' ? null : JSON.parse(text)
    } catch {
      // Preserve the raw body for the error message below.
    }
    if (!response.ok) {
      throw new Error(`v3 API ${action} 失败: ${error_text(body, response.status)}`)
    }
    return body
  }

  async verify(): Promise<void> {
    let result: unknown
    try {
      result = await this.request_json('getBlobGcStatus', undefined)
    } catch (error) {
      throw new Error(
        `无法连接 v3 repository API 或目标版本过旧: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (
      result === null
      || typeof result !== 'object'
      || typeof (result as { registered?: unknown }).registered !== 'number'
      || typeof (result as { ready?: unknown }).ready !== 'boolean'
    ) {
      throw new Error('目标地址不是当前 master 的 MyRepository v3 API（缺少 getBlobGcStatus 响应）')
    }
  }

  async get_or_create_tag(name: string): Promise<V3Tag> {
    const result = await this.request_json('getTagIfNoexistsWillCreateIt', name)
    if (
      result === null
      || typeof result !== 'object'
      || typeof (result as { id?: unknown }).id !== 'number'
      || typeof (result as { title?: unknown }).title !== 'string'
    ) {
      throw new Error(`v3 API 创建的 tag 响应无效: ${JSON.stringify(result)}`)
    }
    return result as V3Tag
  }

  async upload_blob(file: Blob, filename: string): Promise<V3BlobMeta> {
    const form = new FormData()
    form.append('file', file, filename)
    const response = await this.fetcher(this.endpoint('blobs'), {
      method: 'POST',
      body: form,
    })
    const text = await response.text()
    let body: unknown = text
    try {
      body = text === '' ? null : JSON.parse(text)
    } catch {
      // Preserve the raw body for the error message below.
    }
    if (!response.ok) {
      throw new Error(`上传 v3 blob 失败: ${error_text(body, response.status)}`)
    }
    if (
      body === null
      || typeof body !== 'object'
      || typeof (body as { id?: unknown }).id !== 'string'
      || typeof (body as { mime?: unknown }).mime !== 'string'
    ) {
      throw new Error('v3 blob 上传响应无效')
    }
    return body as V3BlobMeta
  }

  async add_item(payload: V3AddItemInput): Promise<{ id: number }> {
    const result = await this.request_json('addItemWithDates', payload)
    if (result === null || typeof result !== 'object' || typeof (result as { id?: unknown }).id !== 'number') {
      throw new Error('v3 API addItemWithDates 响应缺少 id')
    }
    return result as { id: number }
  }

  async add_items_batching(payloads: V3AddItemInput[]): Promise<V3AddItemBatchingResult[]> {
    const result = await this.request_json('addItemWithDatesBatching', payloads)
    if (!Array.isArray(result) || result.length !== payloads.length) {
      throw new Error('v3 API addItemWithDatesBatching 响应数量与请求不一致')
    }
    return result.map((entry, index) => {
      if (entry === null || typeof entry !== 'object' || typeof (entry as { ok?: unknown }).ok !== 'boolean') {
        throw new Error(`v3 API addItemWithDatesBatching 第 ${index} 项响应无效`)
      }
      const value = entry as { ok: boolean; id?: unknown; status?: unknown; message?: unknown }
      if (value.ok) {
        if (typeof value.id !== 'number') {
          throw new Error(`v3 API addItemWithDatesBatching 第 ${index} 项成功响应缺少 id`)
        }
        return { ok: true, id: value.id }
      }
      if (typeof value.status !== 'number' || typeof value.message !== 'string') {
        throw new Error(`v3 API addItemWithDatesBatching 第 ${index} 项错误响应无效`)
      }
      return { ok: false, status: value.status, message: value.message }
    })
  }

  async fileid2blob(payloads: V3FileID2BlobInput[]): Promise<V3FileID2BlobResult[]> {
    const result = await this.request_json('FileID2Blob', payloads)
    if (!Array.isArray(result) || result.length !== payloads.length) {
      throw new Error('v3 API FileID2Blob 响应数量与请求不一致')
    }
    return result.map((entry, index) => {
      if (entry === null || typeof entry !== 'object') {
        throw new Error(`v3 API FileID2Blob 第 ${index} 项响应无效`)
      }
      const value = entry as {
        result?: unknown
        file_id?: unknown
        path?: unknown
        blob?: unknown
        cause?: unknown
      }
      if (value.result === 'done') {
        const blob = value.blob
        if (
          typeof value.file_id !== 'string'
          || typeof value.path !== 'string'
          || blob === null
          || typeof blob !== 'object'
          || typeof (blob as { id?: unknown }).id !== 'string'
          || typeof (blob as { mime?: unknown }).mime !== 'string'
          || typeof (blob as { size?: unknown }).size !== 'number'
        ) {
          throw new Error(`v3 API FileID2Blob 第 ${index} 项成功响应无效`)
        }
        return {
          result: 'done',
          file_id: value.file_id,
          path: value.path,
          blob: blob as V3BlobMeta,
        }
      }
      if (value.result === 'failure' && typeof value.cause === 'string') {
        return { result: 'failure', cause: value.cause }
      }
      throw new Error(`v3 API FileID2Blob 第 ${index} 项响应无效`)
    })
  }

  async lock(): Promise<void> {
    await this.request_json('lock', undefined)
  }

  async unlock(): Promise<void> {
    await this.request_json('unlock', undefined)
  }

  async get_items(ids: number[]): Promise<V3ItemTags[]> {
    const result = await this.request_json('getItems', ids)
    if (
      !Array.isArray(result)
      || result.some(item => (
        item === null
        || typeof item !== 'object'
        || typeof (item as { id?: unknown }).id !== 'number'
        || !Array.isArray((item as { tags?: unknown }).tags)
      ))
    ) {
      throw new Error('v3 API getItems 响应无效')
    }
    return result as V3ItemTags[]
  }

  async update_in_lock(id: number, tags: number[]): Promise<void> {
    await this.request_json('updateInLock', { id, data: { tags } })
  }
}
