import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from 'vitest'

import {
  IMAGE_QUEUE_MAX_WAITING,
  IMAGE_WORKER_MAX_JOB_RETRIES,
} from '../../../src/server/image-processing/constants'
import {
  ImageQueueFullError,
  ImageWorkerExitedError,
  ImageWorkerUnavailableError,
} from '../../../src/server/image-processing/errors'
import {
  ImageConversionQueue,
  type ImageConversionQueueOptions,
  type ImageQueueWorker,
} from '../../../src/server/image-processing/image-queue'
import type {
  ThumbnailRenderInput,
  ThumbnailRenderResult,
} from '../../../src/server/image-processing/types'
import type {
  ImageWorkerJob,
  ImageWorkerJobResult,
} from '../../../src/server/image-processing/worker-protocol'
import { ImageWorkerClient } from '../../../src/server/image-processing/worker-client'

const fixture_path = fileURLToPath(
  new URL('./fixtures/image-worker.mjs', import.meta.url),
)

function thumbnail_input(source_path: string): ThumbnailRenderInput {
  return {
    source_path,
    source_width: 120,
    source_height: 160,
    size: 384,
  }
}

function thumbnail_result(label: string): ThumbnailRenderResult {
  return {
    data: Buffer.from(label),
    width: 120,
    height: 160,
  }
}

function success_for(job: ImageWorkerJob): ImageWorkerJobResult {
  if (job.kind !== 'thumbnail') throw new Error('test only submits thumbnails')
  return {
    kind: 'thumbnail',
    result: thumbnail_result(job.input.source_path),
  }
}

function assert_thumbnail_result(
  result: ImageWorkerJobResult,
): asserts result is Extract<ImageWorkerJobResult, { kind: 'thumbnail' }> {
  expect(result.kind).toBe('thumbnail')
  if (result.kind !== 'thumbnail') throw new Error('expected a thumbnail result')
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function wait_for(condition: () => boolean, timeout_ms = 1_000): Promise<void> {
  const deadline = Date.now() + timeout_ms
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition was not met before timeout')
    await delay(5)
  }
}

function fake_worker(
  request: (job: ImageWorkerJob, call: number) => Promise<ImageWorkerJobResult>,
  state: { calls: ImageWorkerJob[]; concurrency: number[]; stops: number },
): ImageQueueWorker {
  return {
    start: async () => undefined,
    stop: async () => {
      state.stops += 1
    },
    request: async job => {
      state.calls.push(job)
      return request(job, state.calls.length)
    },
    set_concurrency: concurrency => {
      state.concurrency.push(concurrency)
    },
  }
}

function create_fake_queue(
  request: (job: ImageWorkerJob, call: number) => Promise<ImageWorkerJobResult>,
  options: Omit<ImageConversionQueueOptions, 'workerFactory'> = {},
) {
  const state = { calls: [] as ImageWorkerJob[], concurrency: [] as number[], stops: 0 }
  const queue = new ImageConversionQueue({
    ...options,
    workerFactory: () => fake_worker(request, state),
  })
  return { queue, state }
}

test('production waiting limit is the named 1024 constant and image errors carry their HTTP status', () => {
  expect(IMAGE_QUEUE_MAX_WAITING).toBe(1024)
  expect(IMAGE_WORKER_MAX_JOB_RETRIES).toBe(1)
  expect(new ImageQueueFullError()).toMatchObject({ status: 429, retryAfterSeconds: 1 })
  expect(new ImageWorkerUnavailableError()).toMatchObject({ status: 503 })
})

test('Conveyor fills processing capacity then waiting slots, and overflow fails fast with 429', async () => {
  const pending: Array<() => void> = []
  const { queue } = create_fake_queue(async job => new Promise(resolve => {
    pending.push(() => resolve(success_for(job)))
  }), {
    availableParallelism: 1,
    maxWaiting: 1,
  })
  await queue.start()
  try {
    const first = queue.render_thumbnail(thumbnail_input('first'))
    await wait_for(() => pending.length === 1)

    const second = queue.render_thumbnail(thumbnail_input('second'))
    await delay(10)
    expect(pending).toHaveLength(1)

    const overflow = await queue.render_thumbnail(thumbnail_input('third')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(overflow).toBeInstanceOf(ImageQueueFullError)
    expect(overflow).toMatchObject({ status: 429, retryAfterSeconds: 1 })
    expect(pending).toHaveLength(1)

    pending[0]()
    expect((await first).data.toString()).toBe('first')
    await wait_for(() => pending.length === 2)
    pending[1]()
    expect((await second).data.toString()).toBe('second')
  } finally {
    await queue.close()
  }
})

test('worker exit retries the in-flight job once while waiting jobs stay in the Conveyor', async () => {
  let release_retry!: () => void
  const { queue, state } = create_fake_queue((job, call) => {
    if (call === 1) return Promise.reject(new ImageWorkerExitedError())
    if (call === 2) {
      return new Promise<ImageWorkerJobResult>(resolve => {
        release_retry = () => resolve(success_for(job))
      })
    }
    return Promise.resolve(success_for(job))
  }, { availableParallelism: 1, maxWaiting: 1 })
  await queue.start()
  try {
    const first = queue.render_thumbnail(thumbnail_input('first'))
    await wait_for(() => state.calls.length === 2)

    const second = queue.render_thumbnail(thumbnail_input('second'))
    await delay(20)
    expect(state.calls).toHaveLength(2)
    expect(state.calls[0].kind === 'thumbnail' && state.calls[0].input.source_path).toBe('first')
    expect(state.calls[1].kind === 'thumbnail' && state.calls[1].input.source_path).toBe('first')

    release_retry()
    expect((await first).data.toString()).toBe('first')
    await wait_for(() => state.calls.length === 3)
    expect((await second).data.toString()).toBe('second')
    expect(state.calls).toHaveLength(3)
  } finally {
    await queue.close()
  }
})

test('two worker exits exhaust the single retry and produce 503', async () => {
  const { queue, state } = create_fake_queue(async () => {
    throw new ImageWorkerExitedError()
  }, { availableParallelism: 1 })
  await queue.start()
  try {
    const failure = await queue.render_thumbnail(thumbnail_input('crash')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(ImageWorkerUnavailableError)
    expect(failure).toMatchObject({ status: 503 })
    expect(state.calls).toHaveLength(2)
  } finally {
    await queue.close()
  }
})

test('ordinary conversion failures are not retried and are returned unchanged', async () => {
  const conversion_error = new Error('corrupt image')
  const { queue, state } = create_fake_queue(async () => {
    throw conversion_error
  })
  await queue.start()
  try {
    const failure = await queue.render_thumbnail(thumbnail_input('bad')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(failure).toBe(conversion_error)
    expect(failure).not.toBeInstanceOf(ImageWorkerUnavailableError)
    expect(state.calls).toHaveLength(1)
  } finally {
    await queue.close()
  }
})

test('closing stops accepting work and start is final', async () => {
  const { queue, state } = create_fake_queue(async job => success_for(job))
  await queue.start()
  await queue.close()
  await queue.close()
  expect(state.stops).toBe(1)

  await expect(queue.render_thumbnail(thumbnail_input('late'))).rejects
    .toBeInstanceOf(ImageWorkerUnavailableError)
  await expect(queue.start()).rejects.toThrow('图片转换服务已关闭')
})

test('a real worker crash is retried by Conveyor against the restarted worker', async () => {
  const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-image-queue-restart-'))
  const marker = path.join(tmpdir, 'crashed-once')
  const previous_marker = process.env.TEST_IMAGE_WORKER_CRASH_ONCE_FILE
  process.env.TEST_IMAGE_WORKER_CRASH_ONCE_FILE = marker
  const queue = new ImageConversionQueue({
    availableParallelism: 2,
    workerFactory: options => new ImageWorkerClient({
      ...options,
      entryPath: fixture_path,
      execArgv: [],
    }),
  })
  try {
    await queue.start()
    const rendered = await queue.render_thumbnail(thumbnail_input('crash-once'))
    expect(rendered.data.toString()).toBe('thumbnail:crash-once')
    expect(rendered.width).toBe(4)
    expect(rendered.height).toBe(2)
    expect(await fs.readFile(marker, 'utf8')).toBe('crashed')
  } finally {
    await queue.close()
    if (previous_marker === undefined) {
      delete process.env.TEST_IMAGE_WORKER_CRASH_ONCE_FILE
    } else {
      process.env.TEST_IMAGE_WORKER_CRASH_ONCE_FILE = previous_marker
    }
    await fs.rm(tmpdir, { recursive: true, force: true })
  }
})

test('the default worker parallelism comes from os.availableParallelism()', async () => {
  const queue = new ImageConversionQueue({
    workerFactory: options => new ImageWorkerClient({
      ...options,
      entryPath: fixture_path,
      execArgv: [],
    }),
  })
  try {
    await queue.start()
    const rendered = await queue.render_thumbnail(thumbnail_input('default-parallelism'))
    expect(rendered.width).toBe(4)
    expect(rendered.height).toBe(os.availableParallelism())
  } finally {
    await queue.close()
  }
})
