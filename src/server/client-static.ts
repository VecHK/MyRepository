import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { MiddlewareHandler } from 'hono'
import { getMimeType } from 'hono/utils/mime'

import { isV3ApiLikePath } from './api'
import type { ApiBindings } from './api-blob-routes'

function cacheControlFor(pathname: string): string {
  if (pathname === '/' || pathname.endsWith('.html')) {
    return 'no-cache'
  }
  if (pathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable'
  }
  return 'public, max-age=3600'
}

function text_response(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

export function createClientStatic(client_dir: string): MiddlewareHandler<{ Bindings: ApiBindings }> {
  const root = path.resolve(client_dir)
  const index_file = path.join(root, 'index.html')

  return async function clientStatic(c, next) {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next()

    let pathname: string
    try {
      pathname = decodeURIComponent(c.req.path)
    } catch {
      return text_response(400, 'Bad Request')
    }

    if (isV3ApiLikePath(pathname)) return next()

    const file_path = path.resolve(root, `.${pathname}`)
    if (file_path !== root && !file_path.startsWith(`${root}${path.sep}`)) {
      return text_response(404, 'Not Found')
    }

    let file_path_to_serve: string | null = null
    let size = 0
    let cache_control = cacheControlFor(pathname)
    try {
      const stat = await fsp.stat(file_path)
      if (stat.isFile()) {
        file_path_to_serve = file_path
        size = stat.size
      }
    } catch {
      // fall through to SPA fallback / 404
    }

    if (file_path_to_serve === null) {
      if (pathname.startsWith('/assets/') || path.extname(pathname) !== '') {
        return text_response(404, 'Not Found')
      }
      const index_stat = await fsp.stat(index_file)
      file_path_to_serve = index_file
      size = index_stat.size
      cache_control = 'no-cache'
    }

    const content_type = getMimeType(file_path_to_serve) ?? 'application/octet-stream'
    const headers = {
      'Content-Type': content_type,
      'Content-Length': String(size),
      'Cache-Control': cache_control,
    }
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(
      Readable.toWeb(fs.createReadStream(file_path_to_serve)) as ReadableStream,
      { status: 200, headers },
    )
  }
}
