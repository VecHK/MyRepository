import os from 'node:os'

import {
  cleanupConveyor,
  Conveyor,
  type ConveyorInstance,
} from 'vait'

import {
  IMAGE_QUEUE_MAX_WAITING,
  IMAGE_WORKER_MAX_JOB_RETRIES,
  SHARP_CONCURRENCY_INITIAL,
} from './constants'
import {
  ImageQueueFullError,
  ImageWorkerExitedError,
  ImageWorkerUnavailableError,
} from './errors'
import { SharpConcurrencyController } from './concurrency-controller'
import type {
  ImageWorkerJob,
  ImageWorkerJobResult,
} from './worker-protocol'
import { ImageWorkerClient } from './worker-client'
import type {
  BookTextureRenderInput,
  BookTextureRenderOutput,
  ImageService,
  ThumbnailRenderInput,
  ThumbnailRenderResult,
} from './types'

export type ImageQueueWorkerCallbacks = {
  onActivity: (activeSharpOperations: number) => void
  onWorkerExit: () => void
}

export interface ImageQueueWorker {
  start(): Promise<void>
  stop(): Promise<void>
  request(job: ImageWorkerJob): Promise<ImageWorkerJobResult>
  set_concurrency(concurrency: number): void
}

export type ImageQueueWorkerFactory = (options: {
  availableParallelism: number
  initialConcurrency: number
  onActivity: (activeSharpOperations: number) => void
  onWorkerExit: () => void
  execArgv?: string[]
}) => ImageQueueWorker

export type ImageConversionQueueOptions = {
  availableParallelism?: number
  /** Test-only override; production uses IMAGE_QUEUE_MAX_WAITING. */
  maxWaiting?: number
  maxJobRetries?: number
  workerExecArgv?: string[]
  workerFactory?: ImageQueueWorkerFactory
  controller?: {
    intervalMs?: number
    now?: () => number
    setTimeout?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
    clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void
  }
}

const defaultWorkerFactory: ImageQueueWorkerFactory = ({
  availableParallelism,
  initialConcurrency,
  onActivity,
  onWorkerExit,
  execArgv,
}) => new ImageWorkerClient({
  availableParallelism,
  initialConcurrency,
  ...(execArgv === undefined ? {} : { execArgv }),
  onActivity,
  onWorkerExit,
})

/**
 * Main-process image service. Conveyor owns both waiting and processing
 * conversions so its state survives a worker crash; only raw conversion work
 * is delegated to the child process.
 */
export class ImageConversionQueue implements ImageService {
  private readonly availableParallelism: number
  private readonly worker: ImageQueueWorker
  private readonly conveyor: ConveyorInstance<ImageWorkerJob, ImageWorkerJobResult, never>
  private readonly controller: SharpConcurrencyController
  private readonly maxJobRetries: number
  private started = false
  private closed = false

  constructor(options: ImageConversionQueueOptions = {}) {
    const availableParallelism = options.availableParallelism
      ?? (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length)
    if (!Number.isInteger(availableParallelism) || availableParallelism < 1) {
      throw new RangeError('可用逻辑处理器数必须为正整数')
    }
    const maxWaiting = options.maxWaiting ?? IMAGE_QUEUE_MAX_WAITING
    if (!Number.isInteger(maxWaiting) || maxWaiting < 0) {
      throw new RangeError('图片队列等待上限必须是非负整数')
    }
    const maxJobRetries = options.maxJobRetries ?? IMAGE_WORKER_MAX_JOB_RETRIES
    if (!Number.isInteger(maxJobRetries) || maxJobRetries < 0) {
      throw new RangeError('图片任务重试次数必须是非负整数')
    }

    this.availableParallelism = availableParallelism
    this.maxJobRetries = maxJobRetries
    const workerFactory = options.workerFactory ?? defaultWorkerFactory
    this.worker = workerFactory({
      availableParallelism,
      initialConcurrency: SHARP_CONCURRENCY_INITIAL,
      onActivity: active => {
        this.controller?.report_active_operations(active)
      },
      onWorkerExit: () => {
        this.controller?.reset_active_operations()
      },
      ...(options.workerExecArgv === undefined
        ? {}
        : { execArgv: options.workerExecArgv }),
    })
    this.conveyor = Conveyor<ImageWorkerJob, ImageWorkerJobResult>(async job => (
      this.process_job(job)
    ))
    this.conveyor.setCapacity(availableParallelism)
    this.conveyor.setBacklogsLimit(maxWaiting)
    this.controller = new SharpConcurrencyController({
      getLoad: () => ({
        hasProcessing: this.conveyor.getProcessing().length > 0,
        hasBacklog: this.conveyor.getBacklogs().length > 0,
      }),
      apply: concurrency => this.worker.set_concurrency(concurrency),
      ...(options.controller ?? {}),
    })
  }

  async start(): Promise<void> {
    if (this.closed) throw new ImageWorkerUnavailableError('图片转换服务已关闭')
    if (this.started) return
    await this.worker.start()
    this.controller.start()
    this.started = true
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.controller.stop()
    cleanupConveyor(this.conveyor)
    await this.worker.stop()
  }

  get concurrency(): number {
    return this.controller.concurrency
  }

  async render_thumbnail(input: ThumbnailRenderInput): Promise<ThumbnailRenderResult> {
    const result = await this.submit({ kind: 'thumbnail', input })
    if (result.kind !== 'thumbnail') throw new Error('图片 worker 返回了错误的缩略图结果')
    return result.result
  }

  async render_book_texture(input: BookTextureRenderInput): Promise<BookTextureRenderOutput> {
    const result = await this.submit({ kind: 'book_texture', input })
    if (result.kind !== 'book_texture') throw new Error('图片 worker 返回了错误的书封结果')
    return result.result
  }

  private async submit(job: ImageWorkerJob): Promise<ImageWorkerJobResult> {
    if (this.closed) throw new ImageWorkerUnavailableError('图片转换服务已关闭')
    const sent = this.conveyor.send(job)
    const result = await sent.getResult()
    if (result.scene === 'overflow') throw new ImageQueueFullError()
    if (result.scene === 'done') return result.return_value
    if (result.scene === 'processor_failure') {
      throw result.error instanceof Error ? result.error : new Error(String(result.error))
    }
    throw new ImageWorkerUnavailableError()
  }

  private async process_job(job: ImageWorkerJob): Promise<ImageWorkerJobResult> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.worker.request(job)
      } catch (error) {
        if (
          error instanceof ImageWorkerExitedError
          && !this.closed
          && attempt < this.maxJobRetries
        ) {
          continue
        }
        if (error instanceof ImageWorkerExitedError) {
          throw new ImageWorkerUnavailableError()
        }
        throw error
      }
    }
  }
}
