import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import type { Context } from 'koa'
import Router from '@koa/router'
import { koaBody } from 'koa-body'

import { is_blob_id } from './blobs'
import type { V3Repository } from './repo/repository'

export const BLOB_ROUTE_PREFIX = '/blobs'

/** Paths that must be handled by Koa rather than the Vite/static middleware. */
export function isBlobApiLikePath(pathname: string): boolean {
  return pathname === BLOB_ROUTE_PREFIX || pathname.startsWith(`${BLOB_ROUTE_PREFIX}/`)
}

type UploadedFile = {
  filepath: string
  originalFilename: string | null
  mimetype: string | null
  size: number
}

function backData(ctx: Context, body: unknown, status: number = 200): void {
  ctx.status = status
  ctx.set('Content-Type', 'application/json; charset=utf-8')
  ctx.body = JSON.stringify(body)
}

function backFail(ctx: Context, status: number, message: string): void {
  backData(ctx, { message }, status)
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function detect_single_file(ctx: Context): UploadedFile {
  const files = ctx.request.files as Record<string, unknown> | undefined
  if (files === undefined || files === null) {
    throw new Error("upload failure, require 'file' fieldname")
  }
  if (Object.keys(files).length > 1) {
    throw new Error("upload failure, only require 'file' fieldname")
  }
  const value = files['file']
  if (value === undefined) {
    throw new Error("upload failure, require 'file' fieldname")
  }
  if (Array.isArray(value)) {
    throw new Error('upload failure, require single upload')
  }
  if (typeof value !== 'object' || value === null) {
    throw new Error("upload failure, require 'file' fieldname")
  }
  const file = value as Partial<UploadedFile>
  if (typeof file.filepath !== 'string' || file.filepath.length === 0) {
    throw new Error('upload failure, missing temporary file path')
  }
  return {
    filepath: file.filepath,
    originalFilename: typeof file.originalFilename === 'string' ? file.originalFilename : null,
    mimetype: typeof file.mimetype === 'string' ? file.mimetype : null,
    size: typeof file.size === 'number' ? file.size : 0,
  }
}

async function remove_temp_file(file_path: string): Promise<void> {
  try {
    await fsp.rm(file_path, { force: true })
  } catch {
    // Best-effort cleanup of the os.tmpdir() upload file.
  }
}

/**
 * Blob HTTP routes.
 *
 * - `POST /blobs` accepts one multipart part named `file` and returns BlobMeta.
 *   Uploaded bytes are spooled into os.tmpdir() (never into storage_path) and
 *   removed after they have been content-addressed into the blob store.
 * - `GET /blobs/:blob_id` serves the immutable blob bytes.
 */
export function createBlobRouter(repo: V3Repository): Router {
  const router = new Router()

  const single_file_upload = koaBody({
    multipart: true,
    json: false,
    urlencoded: false,
    text: false,
    formidable: {
      uploadDir: os.tmpdir(),
      maxFileSize: Infinity,
      maxTotalFileSize: Infinity,
      multiples: false,
      maxFiles: 1,
      maxFields: 1,
      allowEmptyFiles: false,
      keepExtensions: true,
      filter: part => part.name === 'file' || part.name === 'purpose',
    },
  })

  router.post(
    BLOB_ROUTE_PREFIX,
    async (ctx, next) => {
      try {
        await single_file_upload(ctx, next)
      } catch (error) {
        backFail(ctx, 400, `upload failure: ${error_message(error)}`)
      }
    },
    async (ctx) => {
      let file: UploadedFile | null = null
      try {
        file = detect_single_file(ctx)
        const bytes = await fsp.readFile(file.filepath)
        const body = ctx.request.body as Record<string, unknown> | undefined
        const raw_purpose = body?.purpose
        const purpose = raw_purpose === undefined
          ? undefined
          : typeof raw_purpose === 'string' ? raw_purpose : null
        if (purpose === null) throw new Error('purpose 必须是单个字符串字段')
        const meta = await repo.upload_blob({
          bytes,
          filename: file.originalFilename ?? '',
          ...(purpose === undefined ? {} : { purpose }),
        })
        backData(ctx, meta)
      } catch (error) {
        backFail(ctx, 400, error_message(error))
      } finally {
        if (file !== null) {
          await remove_temp_file(file.filepath)
        }
      }
    },
  )

  router.get(`${BLOB_ROUTE_PREFIX}/:blob_id`, async (ctx) => {
    const blob_id = ctx.params.blob_id
    if (typeof blob_id !== 'string' || !is_blob_id(blob_id)) {
      backFail(ctx, 400, `非法 blob id: ${String(blob_id)}`)
      return
    }
    const meta = repo.get_blob_meta(blob_id)
    if (meta === null) {
      backFail(ctx, 404, `blob not found: ${blob_id}`)
      return
    }
    const file_path = await repo.resolve_blob_path(blob_id)
    if (file_path === null) {
      backFail(ctx, 404, `blob not found: ${blob_id}`)
      return
    }
    const stat = await fsp.stat(file_path).catch(() => null)
    if (stat === null || !stat.isFile()) {
      backFail(ctx, 404, `blob not found: ${blob_id}`)
      return
    }
    ctx.set('Content-Type', meta.mime)
    ctx.set('Content-Length', String(stat.size))
    ctx.set('Cache-Control', 'public, max-age=31536000, immutable')
    ctx.body = fs.createReadStream(file_path)
  })

  return router
}
