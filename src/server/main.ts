import fs from 'fs'
import http from 'http'
import path from 'path'
import { fileURLToPath } from 'url'
import type { ServerResponse } from 'http'
import { getRequestListener } from '@hono/node-server'
import type { ViteDevServer } from 'vite'

import programStart, { type V3ServerConfig } from './program-start'
import { type V3Repository } from './repo/repository'
import { createApi, isV3ApiLikePath } from './api'
import { waitForBackup } from './backup'
import { createClientStatic } from './client-static'
import diagnosis from './diagnosis'
import { ImageConversionQueue } from './image-processing/image-queue'
import type { BlobStorageFault } from '../shared/blob-health'

const project_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const client_dir = path.join(project_root, 'build')

serverStart().catch((err) => {
  console.error(err)
  process.exit(1)
})

async function serverStart() {
  const image_service = new ImageConversionQueue()
  let repo: V3Repository | null = null
  let gc_started = false
  try {
    const started = await programStart(undefined, image_service)
    repo = started.repo
    const blob_health = repo.blob_health
    const print_block = (fault: BlobStorageFault) => {
      console.error([
        '================ Blob 存储已封锁 ================',
        `时间: ${new Date(fault.detected_at).toISOString()}`,
        `操作: ${fault.operation}`,
        `类型: ${fault.kind}`,
        `Pack: ${fault.pack_id ?? '—'}`,
        `Blob: ${fault.blob_id === null ? '—' : `$blob_${fault.blob_id}`}`,
        `文件: ${fault.path ?? '—'}`,
        `错误: ${fault.message}`,
        ...(fault.cause === null ? [] : [`原因: ${fault.cause}`]),
        '当前仅允许 getStatus；修复 Pack 后可在 Web 封锁页“跳过”；静默损坏的 Pack 还需成功完成一次深度校验。',
        '=================================================',
      ].join('\n'))
    }
    blob_health.on_fault(print_block)
    blob_health.on_skip(() => {
      console.warn('已跳过 Blob 存储封锁；再次访问仍损坏的 Pack 会立即重新封锁。')
    })
    const loaded_block = blob_health.current_fault()
    if (loaded_block !== null) print_block(loaded_block)
    await image_service.start()
    await repo.gc.start()
    gc_started = true

    await diagnosis(repo, async () => {
      console.log('server api creating')
      await createServerApi(started.config, repo!, image_service)
      console.log('server api created')
    })
  } catch (error) {
    await image_service.close().catch(() => undefined)
    if (repo !== null) {
      if (gc_started) await repo.gc.stop().catch(() => undefined)
      repo.close()
    }
    throw error
  }
}

function sendInternalError(res: ServerResponse, err: unknown) {
  console.error(err)
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.statusCode = 500
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.end('Internal Server Error')
}

async function createServerApi(
  config: V3ServerConfig,
  repo: V3Repository,
  image_service: ImageConversionQueue,
) {
  const is_dev = process.env.NODE_ENV !== 'production'

  if (!is_dev && !fs.existsSync(path.join(client_dir, 'index.html'))) {
    throw new Error(
      `前端构建产物不存在: ${path.join(client_dir, 'index.html')}，请先运行 npm run build-front`
    )
  }

  const app = createApi(repo, config)
  if (!is_dev) {
    app.use('*', createClientStatic(client_dir))
  }

  const http_server = http.createServer()
  const api_listener = getRequestListener(app.fetch)
  let vite: ViteDevServer | undefined

  if (is_dev) {
    const { createServer } = await import('vite')
    vite = await createServer({
      appType: 'spa',
      server: {
        middlewareMode: true,
        hmr: { server: http_server },
      },
    })
  }

  http_server.on('request', (req, res) => {
    try {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname

      if (isV3ApiLikePath(pathname)) {
        void Promise.resolve(api_listener(req, res)).catch(err => {
          sendInternalError(res, err)
        })
        return
      }

      if (vite !== undefined) {
        vite.middlewares(req, res, (err: unknown) => {
          if (err !== undefined && err !== null) {
            sendInternalError(res, err)
            return
          }
          if (!res.headersSent) {
            res.statusCode = 404
            res.end('Not Found')
          }
        })
        return
      }

      void Promise.resolve(api_listener(req, res)).catch(err => {
        sendInternalError(res, err)
      })
    } catch (err) {
      sendInternalError(res, err)
    }
  })

  await new Promise<void>((resolve, reject) => {
    const on_error = (error: Error) => {
      http_server.off('listening', on_listening)
      reject(error)
    }
    const on_listening = () => {
      http_server.off('error', on_error)
      resolve()
    }
    http_server.once('error', on_error)
    http_server.once('listening', on_listening)
    http_server.listen(config.http_port)
  })

  console.log(
    `server listening on http://localhost:${config.http_port} (${is_dev ? 'development + vite middleware' : 'production'})`
  )

  const close = async () => {
    if (vite !== undefined) {
      await vite.close()
      vite = undefined
    }
    // Stop accepting requests, then retire queued image work before waiting for
    // open responses. Otherwise a large image backlog can delay shutdown until
    // every queued conversion finishes.
    const http_server_closed = new Promise<void>((resolve) => http_server.close(() => resolve()))
    await image_service.close()
    await http_server_closed
    await waitForBackup(repo)
    await repo.gc.stop()
    repo.close()
  }

  process.once('SIGINT', () => {
    void close().finally(() => process.exit(0))
  })
  process.once('SIGTERM', () => {
    void close().finally(() => process.exit(0))
  })
}
