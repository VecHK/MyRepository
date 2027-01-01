import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import { Hono, type Context } from 'hono'
import type { HttpBindings } from '@hono/node-server'
import formidable from 'formidable'

import { formatBlobId, parseBlobId } from '../shared/blob-id'
import { blob_etag, resolve_byte_range } from './blob-range'
import { BlobStorageBlockedError, blob_blocked_response_body } from './blob-health'
import { admitRequest } from './backup'
import type { V3Repository } from './repo/repository'

export const BLOB_ROUTE_PREFIX = '/blobs'

export type ApiBindings = HttpBindings

/** Paths that must be handled by Hono rather than the Vite/static middleware. */
export function isBlobApiLikePath(pathname: string): boolean {
  return pathname === BLOB_ROUTE_PREFIX || pathname.startsWith(`${BLOB_ROUTE_PREFIX}/`)
}

type UploadedFile = {
  filepath: string
  originalFilename: string | null
  mimetype: string | null
  size: number
  hash: string
}

function json_response(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function detect_single_file(files: unknown): UploadedFile {
  if (files === undefined || files === null || typeof files !== 'object') {
    throw new Error("upload failure, require 'file' fieldname")
  }
  const record = files as Record<string, unknown>
  if (Object.keys(record).length > 1) {
    throw new Error("upload failure, only require 'file' fieldname")
  }
  const value = record['file']
  if (value === undefined) {
    throw new Error("upload failure, require 'file' fieldname")
  }
  const single = Array.isArray(value) ? value[0] : value
  if (Array.isArray(value) && value.length !== 1) throw new Error('upload failure, require single upload')
  if (typeof single !== 'object' || single === null) {
    throw new Error("upload failure, require 'file' fieldname")
  }
  const file = single as Partial<UploadedFile>
  if (typeof file.filepath !== 'string' || file.filepath.length === 0) {
    throw new Error('upload failure, missing temporary file path')
  }
  if (typeof file.hash !== 'string' || !/^[0-9a-f]{64}$/.test(file.hash)) {
    throw new Error('upload failure, missing SHA-256')
  }
  return {
    filepath: file.filepath,
    originalFilename: typeof file.originalFilename === 'string' ? file.originalFilename : null,
    mimetype: typeof file.mimetype === 'string' ? file.mimetype : null,
    size: typeof file.size === 'number' ? file.size : 0,
    hash: file.hash,
  }
}

async function remove_temp_file(file_path: string): Promise<void> {
  try {
    await fsp.rm(file_path, { force: true })
  } catch {
    // Best-effort cleanup of the os.tmpdir() upload file.
  }
}

type UploadedRequest = {
  file: UploadedFile
  purpose: string | undefined
}

async function parse_upload(req: HttpBindings['incoming'], upload_dir: string): Promise<UploadedRequest> {
  const form = formidable({
    uploadDir: upload_dir,
    maxFileSize: Infinity,
    maxTotalFileSize: Infinity,
    multiples: false,
    maxFiles: 1,
    maxFields: 1,
    allowEmptyFiles: false,
    keepExtensions: true,
    hashAlgorithm: 'sha256',
    filter: part => part.name === 'file' || part.name === 'purpose',
  })
  const [fields, files] = await new Promise<[Record<string, unknown>, Record<string, unknown>]>((resolve, reject) => {
    form.parse(req, (error, parsed_fields, parsed_files) => {
      if (error) reject(error)
      else resolve([
        parsed_fields as unknown as Record<string, unknown>,
        parsed_files as unknown as Record<string, unknown>,
      ])
    })
  })
  const file = detect_single_file(files)
  const raw_purpose = fields.purpose
  let purpose: string | undefined
  if (raw_purpose !== undefined) {
    if (typeof raw_purpose === 'string') purpose = raw_purpose
    else if (Array.isArray(raw_purpose) && raw_purpose.length === 1 && typeof raw_purpose[0] === 'string') {
      purpose = raw_purpose[0]
    } else {
      await remove_temp_file(file.filepath)
      throw new Error('purpose 必须是单个字符串字段')
    }
  }
  return { file, purpose }
}

function headers_for_blob(
  meta: { mime: string },
  size: number,
  etag: string,
): Record<string, string> {
  return {
    'Content-Type': meta.mime,
    'Content-Length': String(size),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
  }
}

/**
 * Blob HTTP routes.
 *
 * - `POST /blobs` accepts one multipart file part `file` plus optional
 *   `purpose`, spools the upload into os.tmpdir(), and returns BlobMeta.
 * - `GET /HEAD /blobs/:blob_id` serves the immutable blob. Single-range
 *   Range requests return 206; unsatisfiable ranges return 416.
 */
export function createBlobRouter(repo: V3Repository): Hono<{ Bindings: ApiBindings }> {
  const router = new Hono<{ Bindings: ApiBindings }>()
  const block_if_needed = async (c: Context<{ Bindings: ApiBindings }>, next: () => Promise<void>) => {
    const fault = repo.blob_health.current_fault()
    if (fault !== null) return json_response(blob_blocked_response_body(fault), 503)
    await next()
  }
  router.use(BLOB_ROUTE_PREFIX, block_if_needed)
  router.use(`${BLOB_ROUTE_PREFIX}/*`, block_if_needed)

  router.post(BLOB_ROUTE_PREFIX, async (c, next) => {
    const release = admitRequest(repo, 'uploadBlob')
    if (!release) return json_response({ message: '仓库正在备份' }, 423)
    try { await next() } finally { release() }
  }, async (c) => {
    // Give every request its own temp directory so any parser failure (too
    // many files/fields, aborted client, malformed multipart) can remove all
    // partially written uploads instead of leaking them into os.tmpdir().
    const upload_dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'myrepository-upload-'))
    try {
      let parsed: UploadedRequest
      try {
        parsed = await parse_upload(c.env.incoming, upload_dir)
      } catch (error) {
        return json_response({ message: `upload failure: ${error_message(error)}` }, 400)
      }
      try {
        const meta = await repo.upload_staged_blob({
          file_path: parsed.file.filepath,
          hash: parsed.file.hash,
          size: parsed.file.size,
          filename: parsed.file.originalFilename ?? '',
          ...(parsed.purpose === undefined ? {} : { purpose: parsed.purpose }),
        })
        return json_response({ ...meta, id: formatBlobId(meta.id) })
      } catch (error) {
        if (error instanceof BlobStorageBlockedError) {
          return json_response(blob_blocked_response_body(error.fault), 503)
        }
        return json_response({ message: error_message(error) }, 400)
      }
    } finally {
      await fsp.rm(upload_dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  const get_blob = async (c: Context<{ Bindings: ApiBindings }>) => {
    const requested = c.req.param('blob_id')
    const blob_id = parseBlobId(requested)
    if (!blob_id) {
      return json_response({ message: `非法 blob id: ${String(requested)}` }, 400)
    }
    return serve(c, blob_id, requested!)
  }

  async function serve(c: Context<{ Bindings: ApiBindings }>, blob_id: string, requested: string) {
    const meta = repo.get_blob_meta(blob_id)
    if (meta === null) return json_response({ message: `blob not found: ${blob_id}` }, 404)
    const handle = await repo.open_blob(blob_id)
    if (handle === null) {
      return json_response({ message: `blob not found: ${blob_id}` }, 404)
    }

    const size = handle.size
    const etag = blob_etag(requested)
    const if_range = c.req.header('if-range')
    const ranged = if_range === undefined || if_range.trim() === etag
      ? resolve_byte_range(c.req.header('range'), size)
      : { kind: 'full' as const }

    if (ranged.kind === 'unsatisfiable') {
      handle.release()
      return new Response(null, {
        status: 416,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes */${size}`,
          ETag: etag,
        },
      })
    }

    const is_head = c.req.method === 'HEAD'
    const stream = (bounds?: { start: number; end: number }) => {
      const reader = handle.create_stream(
        bounds?.start ?? 0,
        bounds?.end ?? Math.max(0, size - 1),
      )
      let released = false
      const release = () => {
        if (released) return
        released = true
        handle.release()
      }
      reader.once('close', release)
      reader.once('error', release)
      return Readable.toWeb(reader) as ReadableStream
    }
    if (ranged.kind === 'partial') {
      const length = ranged.end - ranged.start + 1
      const headers = {
        ...headers_for_blob(meta, length, etag),
        'Content-Range': `bytes ${ranged.start}-${ranged.end}/${size}`,
      }
      if (is_head) {
        handle.release()
        return new Response(null, { status: 206, headers })
      }
      return new Response(
        stream({ start: ranged.start, end: ranged.end }),
        { status: 206, headers },
      )
    }

    if (is_head) {
      handle.release()
      return new Response(null, { status: 200, headers: headers_for_blob(meta, size, etag) })
    }
    return new Response(
      stream(),
      { status: 200, headers: headers_for_blob(meta, size, etag) },
    )
  }

  router.on(['GET', 'HEAD'], `${BLOB_ROUTE_PREFIX}/:blob_id`, get_blob)

  return router
}
