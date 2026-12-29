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
import { createClientStatic } from './client-static'
import diagnosis from './diagnosis'
import { ImageConversionQueue } from './image-processing/image-queue'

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

  const app = createApi(repo)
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
