import fs from 'fs'
import path from 'path'
import type Koa from 'koa'
import { isApiLikePath } from './api/paths'

function cacheControlFor(pathname: string): string {
  if (pathname === '/' || pathname.endsWith('.html')) {
    return 'no-cache'
  }
  if (pathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable'
  }
  return 'public, max-age=3600'
}

export function createClientStatic(client_dir: string) {
  const root = path.resolve(client_dir)
  const index_file = path.join(root, 'index.html')

  return async function clientStatic(ctx: Koa.Context, next: Koa.Next) {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
      return next()
    }

    let pathname: string
    try {
      pathname = decodeURIComponent(ctx.path)
    } catch {
      ctx.throw(400)
    }

    if (isApiLikePath(pathname)) {
      return next()
    }

    const file_path = path.resolve(root, `.${pathname}`)
    if (file_path !== root && !file_path.startsWith(`${root}${path.sep}`)) {
      ctx.throw(404)
    }

    try {
      const stat = await fs.promises.stat(file_path)
      if (stat.isFile()) {
        ctx.set('Cache-Control', cacheControlFor(pathname))
        ctx.set('Content-Length', String(stat.size))
        ctx.type = path.extname(file_path)
        ctx.body = fs.createReadStream(file_path)
        return
      }
    } catch {
      // fall through to SPA fallback / 404
    }

    if (pathname.startsWith('/assets/') || path.extname(pathname) !== '') {
      ctx.throw(404)
    }

    const index_stat = await fs.promises.stat(index_file)
    ctx.set('Cache-Control', 'no-cache')
    ctx.set('Content-Length', String(index_stat.size))
    ctx.type = 'html'
    ctx.body = fs.createReadStream(index_file)
  }
}
