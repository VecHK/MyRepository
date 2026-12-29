import sharp from 'sharp'

import {
  LocalSharpImageService,
} from './local-service'
import type {
  ImageWorkerFromParentMessage,
  ImageWorkerJob,
  ImageWorkerJobResult,
  ImageWorkerToParentMessage,
} from './worker-protocol'
import type { SharpOperationRunner } from '../utils/sharp-operation'
import { create_reporting_sharp_operation_runner } from '../utils/sharp-operation'

sharp.cache(false)

let configured = false
let shuttingDown = false
const activeJobs = new Set<Promise<void>>()

function send(message: ImageWorkerToParentMessage): void {
  if (process.connected && process.send !== undefined) process.send(message)
}

const runSharpOperation: SharpOperationRunner = create_reporting_sharp_operation_runner(active => {
  send({ type: 'sharp-activity', active })
})

const imageService = new LocalSharpImageService({ runSharpOperation })

async function render_job(job: ImageWorkerJob): Promise<ImageWorkerJobResult> {
  if (job.kind === 'thumbnail') {
    return { kind: 'thumbnail', result: await imageService.render_thumbnail(job.input) }
  }
  return { kind: 'book_texture', result: await imageService.render_book_texture(job.input) }
}

function handle_job(jobId: number, job: ImageWorkerJob): void {
  if (!configured) {
    send({ type: 'job-result', jobId, ok: false, message: '图片 worker 尚未完成并发配置' })
    return
  }
  if (shuttingDown) {
    send({ type: 'job-result', jobId, ok: false, message: '图片 worker 正在关闭' })
    return
  }
  const task = render_job(job).then(result => {
    send({ type: 'job-result', jobId, ok: true, result })
  }, error => {
    send({
      type: 'job-result',
      jobId,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    })
  }).finally(() => {
    activeJobs.delete(task)
  })
  activeJobs.add(task)
}

process.on('message', (message: ImageWorkerFromParentMessage) => {
  if (message.type === 'configure') {
    sharp.concurrency(message.concurrency)
    configured = true
    send({ type: 'configured', concurrency: sharp.concurrency() })
    return
  }
  if (message.type === 'job') {
    handle_job(message.jobId, message.job)
    return
  }
  if (message.type === 'shutdown') {
    shuttingDown = true
    void Promise.allSettled([...activeJobs]).finally(() => process.exit(0))
  }
})

process.on('disconnect', () => {
  process.exit(0)
})

process.on('uncaughtException', error => {
  // A native crash is not recoverable here; let the parent supervisor see the
  // exit and retry the in-flight Conveyor tasks once.
  console.error('[image-worker] uncaught exception:', error)
  process.exit(1)
})

process.on('unhandledRejection', reason => {
  console.error('[image-worker] unhandled rejection:', reason)
  process.exit(1)
})

send({
  type: 'ready',
  pid: process.pid,
  uvThreadPoolSize: process.env.UV_THREADPOOL_SIZE ?? null,
})
