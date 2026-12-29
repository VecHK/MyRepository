import { fork, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  IMAGE_WORKER_RESTART_BACKOFF_MS,
} from './constants'
import {
  ImageWorkerClosedError,
  ImageWorkerExitedError,
} from './errors'
import type {
  ImageWorkerFromParentMessage,
  ImageWorkerJob,
  ImageWorkerJobResult,
  ImageWorkerToParentMessage,
} from './worker-protocol'
import type {
  BookTextureRenderOutput,
  ThumbnailRenderResult,
} from './types'

const worker_entry_path = fileURLToPath(new URL('./worker-entry.ts', import.meta.url))

type PendingJob = {
  child: ChildProcess
  resolve: (result: ImageWorkerJobResult) => void
  reject: (error: Error) => void
}

type ReadyWaiter = {
  resolve: () => void
  reject: (error: Error) => void
}

export type ImageWorkerClientOptions = {
  availableParallelism: number
  initialConcurrency: number
  /** Runtime flags used to launch the TypeScript worker entry. */
  execArgv?: string[]
  /** Protocol-compatible entry; defaults to the production image worker. */
  entryPath?: string
  onActivity?: (activeSharpOperations: number) => void
  onWorkerExit?: () => void
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function as_buffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  }
  throw new Error('图片 worker 返回的图片数据无效')
}

function normalize_result(result: ImageWorkerJobResult): ImageWorkerJobResult {
  if (result.kind === 'thumbnail') {
    const thumbnail: ThumbnailRenderResult = {
      ...result.result,
      data: as_buffer(result.result.data),
    }
    return { kind: 'thumbnail', result: thumbnail }
  }
  const book: BookTextureRenderOutput = {
    ...result.result,
    files: result.result.files.map(file => ({
      ...file,
      data: as_buffer(file.data),
    })),
  }
  return { kind: 'book_texture', result: book }
}

/**
 * Parent-side supervisor and RPC transport for the single image worker
 * process. Queueing, retry and Sharp concurrency policy live above this class.
 */
export class ImageWorkerClient {
  private readonly availableParallelism: number
  private readonly execArgv: string[]
  private readonly entryPath: string
  private readonly onActivity?: (activeSharpOperations: number) => void
  private readonly onWorkerExit?: () => void

  private desiredConcurrency: number
  private child: ChildProcess | null = null
  private readonly pending = new Map<number, PendingJob>()
  private readonly readyWaiters = new Set<ReadyWaiter>()
  private nextJobId = 1
  private ready = false
  private started = false
  private closing = false
  private restartAttempt = 0
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private initialStart: {
    resolve: () => void
    reject: (error: Error) => void
  } | null = null

  constructor(options: ImageWorkerClientOptions) {
    if (!Number.isInteger(options.availableParallelism) || options.availableParallelism < 1) {
      throw new RangeError('可用逻辑处理器数必须为正整数')
    }
    if (!Number.isInteger(options.initialConcurrency) || options.initialConcurrency < 1) {
      throw new RangeError('初始 Sharp 并发必须为正整数')
    }
    this.availableParallelism = options.availableParallelism
    this.desiredConcurrency = options.initialConcurrency
    this.execArgv = options.execArgv ?? ['--loader', 'ts-node/esm']
    this.entryPath = options.entryPath ?? worker_entry_path
    this.onActivity = options.onActivity
    this.onWorkerExit = options.onWorkerExit
  }

  /** Resolves only after the first worker is running with its initial concurrency applied. */
  start(): Promise<void> {
    if (this.closing) return Promise.reject(new ImageWorkerClosedError())
    if (this.started) return Promise.resolve()
    if (this.initialStart !== null) throw new Error('image worker is already starting')
    return new Promise<void>((resolve, reject) => {
      this.initialStart = { resolve, reject }
      this.spawn_child()
    })
  }

  async stop(): Promise<void> {
    if (this.closing) return
    this.closing = true
    this.ready = false
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    const closed = new ImageWorkerClosedError()
    for (const waiter of this.readyWaiters) waiter.reject(closed)
    this.readyWaiters.clear()
    if (this.initialStart !== null) {
      this.initialStart.reject(closed)
      this.initialStart = null
    }
    for (const [jobId, pending] of this.pending) {
      this.pending.delete(jobId)
      pending.reject(closed)
    }

    const child = this.child
    this.child = null
    if (child === null || child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
    if (child.connected) {
      try {
        this.send_to(child, { type: 'shutdown' })
      } catch {
        child.kill('SIGTERM')
      }
    } else {
      child.kill('SIGTERM')
    }
    let timeout_timer: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      exited.then(() => 'exited'),
      new Promise<'timeout'>(resolve => {
        timeout_timer = setTimeout(() => resolve('timeout'), 2000)
      }),
    ])
    if (timeout_timer !== undefined) clearTimeout(timeout_timer)
    if (outcome === 'timeout' && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await new Promise<void>(resolve => child.once('exit', () => resolve()))
    }
  }

  set_concurrency(concurrency: number): void {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError('Sharp 并发必须为正整数')
    }
    this.desiredConcurrency = concurrency
    if (this.ready && this.child !== null && this.child.connected) {
      try {
        this.send_to(this.child, { type: 'configure', concurrency })
      } catch {
        // Exit handling rejects the in-flight requests and schedules a restarted
        // worker with the latest desired concurrency.
      }
    }
  }

  async request(job: ImageWorkerJob): Promise<ImageWorkerJobResult> {
    for (;;) {
      await this.wait_for_ready()
      if (this.closing) throw new ImageWorkerClosedError()
      const child = this.child
      if (child === null || !this.ready || !child.connected) continue
      const jobId = this.nextJobId
      this.nextJobId += 1
      return await new Promise<ImageWorkerJobResult>((resolve, reject) => {
        this.pending.set(jobId, { child, resolve, reject })
        const on_send_error = (error: Error | null) => {
          if (error === null) return
          this.reject_pending(jobId, child, new ImageWorkerExitedError(error.message))
        }
        try {
          child.send({ type: 'job', jobId, job }, on_send_error)
        } catch (error) {
          this.reject_pending(jobId, child, new ImageWorkerExitedError(error_message(error)))
        }
      })
    }
  }

  private wait_for_ready(): Promise<void> {
    if (this.closing) return Promise.reject(new ImageWorkerClosedError())
    if (this.ready && this.child !== null && this.child.connected) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      this.readyWaiters.add({ resolve, reject })
    })
  }

  private send_to(child: ChildProcess, message: ImageWorkerFromParentMessage): void {
    if (!child.connected) throw new ImageWorkerExitedError()
    child.send(message)
  }

  private spawn_child(): void {
    let child: ChildProcess
    try {
      child = fork(this.entryPath, [], {
        env: {
          ...process.env,
          UV_THREADPOOL_SIZE: String(this.availableParallelism),
        },
        execArgv: this.execArgv,
        serialization: 'advanced',
      })
    } catch (error) {
      this.handle_spawn_failure(error)
      return
    }
    this.child = child
    this.ready = false
    child.on('message', (message: ImageWorkerToParentMessage) => {
      this.handle_message(child, message)
    })
    child.on('error', error => {
      if (child !== this.child) return
      this.reject_child_jobs(child, new ImageWorkerExitedError(error.message))
    })
    child.on('disconnect', () => {
      if (child !== this.child) return
      // The IPC channel is gone, so no in-flight job result can arrive. Stop
      // dispatching immediately and make sure the process exits so the normal
      // exit handler can restart it. Without this, request() could observe
      // ready=true plus connected=false and spin on resolved ready promises.
      this.ready = false
      if (this.closing) return
      this.reject_child_jobs(child, new ImageWorkerExitedError('图片 worker IPC 连接已断开'))
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill('SIGTERM')
        } catch {
          // The exit handler still owns restart decisions.
        }
      }
    })
    child.once('exit', (code, signal) => {
      this.handle_exit(child, code, signal)
    })
  }

  private handle_spawn_failure(error: unknown): void {
    const failure = new ImageWorkerExitedError(`启动图片 worker 失败: ${error_message(error)}`)
    if (!this.started) {
      this.initialStart?.reject(failure)
      this.initialStart = null
      return
    }
    this.schedule_restart()
  }

  private handle_message(child: ChildProcess, message: ImageWorkerToParentMessage): void {
    if (child !== this.child || this.closing) return
    if (message.type === 'ready') {
      try {
        this.send_to(child, {
          type: 'configure',
          concurrency: this.desiredConcurrency,
        })
      } catch {
        // Exit handling will either fail initial start or restart the worker.
      }
      return
    }
    if (message.type === 'configured') {
      if (this.ready) return
      if (message.concurrency !== this.desiredConcurrency) {
        try {
          this.send_to(child, {
            type: 'configure',
            concurrency: this.desiredConcurrency,
          })
        } catch {
          // See above.
        }
        return
      }
      this.ready = true
      this.restartAttempt = 0
      const initial = this.initialStart
      this.initialStart = null
      this.started = true
      for (const waiter of this.readyWaiters) waiter.resolve()
      this.readyWaiters.clear()
      initial?.resolve()
      return
    }
    if (message.type === 'sharp-activity') {
      this.onActivity?.(message.active)
      return
    }
    if (message.type === 'job-result') {
      const pending = this.pending.get(message.jobId)
      if (pending === undefined || pending.child !== child) return
      this.pending.delete(message.jobId)
      if (!message.ok) {
        pending.reject(new Error(message.message))
        return
      }
      try {
        pending.resolve(normalize_result(message.result))
      } catch (error) {
        pending.reject(error instanceof Error ? error : new Error(String(error)))
      }
    }
  }

  private reject_child_jobs(child: ChildProcess, error: Error): void {
    for (const [jobId, pending] of this.pending) {
      if (pending.child !== child) continue
      this.pending.delete(jobId)
      pending.reject(error)
    }
  }

  private reject_pending(jobId: number, child: ChildProcess, error: Error): void {
    const pending = this.pending.get(jobId)
    if (pending === undefined || pending.child !== child) return
    this.pending.delete(jobId)
    pending.reject(error)
  }

  private handle_exit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (child !== this.child) return
    this.child = null
    this.ready = false
    const failure = new ImageWorkerExitedError(
      `图片 worker 进程已退出 (code=${String(code)}, signal=${String(signal)})`,
    )
    this.reject_child_jobs(child, failure)
    this.onWorkerExit?.()

    if (this.closing) return
    if (!this.started) {
      this.initialStart?.reject(failure)
      this.initialStart = null
      for (const waiter of this.readyWaiters) waiter.reject(failure)
      this.readyWaiters.clear()
      return
    }
    this.schedule_restart()
  }

  private schedule_restart(): void {
    if (this.closing) return
    if (this.restartTimer !== null) clearTimeout(this.restartTimer)
    const delay = IMAGE_WORKER_RESTART_BACKOFF_MS[
      Math.min(this.restartAttempt, IMAGE_WORKER_RESTART_BACKOFF_MS.length - 1)
    ]
    this.restartAttempt += 1
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (!this.closing) this.spawn_child()
    }, delay)
  }
}
