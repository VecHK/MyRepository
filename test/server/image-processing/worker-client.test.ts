import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  ImageWorkerClient,
  type ImageWorkerClientOptions,
} from '../../../src/server/image-processing/worker-client'
import {
  ImageWorkerClosedError,
  ImageWorkerExitedError,
} from '../../../src/server/image-processing/errors'
import type {
  ImageWorkerJob,
  ImageWorkerJobResult,
} from '../../../src/server/image-processing/worker-protocol'

const fixture_path = fileURLToPath(new URL('./fixtures/image-worker.mjs', import.meta.url))

const clients: ImageWorkerClient[] = []
let tmpdir: string
let log_path: string

beforeEach(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-image-worker-client-'))
  log_path = path.join(tmpdir, 'worker.log')
  process.env.TEST_IMAGE_WORKER_LOG = log_path
})

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.stop().catch(() => undefined)
  }
  delete process.env.TEST_IMAGE_WORKER_LOG
  delete process.env.TEST_IMAGE_WORKER_EXIT_BEFORE_READY
  delete process.env.TEST_IMAGE_WORKER_CRASH_ONCE_FILE
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function make_client(options: Partial<ImageWorkerClientOptions> = {}): ImageWorkerClient {
  const client = new ImageWorkerClient({
    availableParallelism: 3,
    initialConcurrency: 4,
    entryPath: fixture_path,
    execArgv: [],
    ...options,
  })
  clients.push(client)
  return client
}

function thumbnail_job(source_path: string): ImageWorkerJob {
  return {
    kind: 'thumbnail',
    input: {
      source_path,
      source_width: 120,
      source_height: 160,
      size: 384,
    },
  }
}

function as_thumbnail(result: ImageWorkerJobResult) {
  expect(result.kind).toBe('thumbnail')
  if (result.kind !== 'thumbnail') throw new Error('expected a thumbnail result')
  return result.result
}

async function read_log(): Promise<string> {
  try {
    return await fs.readFile(log_path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

function starts_in(log: string): number {
  return log.split('\n').filter(line => line.startsWith('start ')).length
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

describe('ImageWorkerClient', () => {
  test('waits for configure before jobs, forwards activity, and syncs concurrency changes', async () => {
    const activities: number[] = []
    const client = make_client({
      onActivity: active => activities.push(active),
    })

    await client.start()
    await client.start()
    expect(activities).toEqual([])

    const activity_result = as_thumbnail(await client.request(thumbnail_job('activity')))
    expect(activity_result.data.equals(Buffer.from('thumbnail:activity'))).toBe(true)
    expect(activity_result.width).toBe(4)
    expect(activity_result.height).toBe(3)
    expect(activities).toEqual([1, 0])

    client.set_concurrency(2)
    const configured_result = as_thumbnail(await client.request(thumbnail_job('normal')))
    expect(configured_result.width).toBe(2)
    expect(configured_result.height).toBe(3)

    const log = await read_log()
    expect(starts_in(log)).toBe(1)
    expect(log).toContain('configure:4')
    expect(log).toContain('configure:2')
  })

  test('a crash rejects the in-flight job, restarts the worker and applies an offline concurrency change', async () => {
    let exit_count = 0
    let resolve_exit!: () => void
    const exited = new Promise<void>(resolve => {
      resolve_exit = resolve
    })
    const client = make_client({
      availableParallelism: 2,
      onWorkerExit: () => {
        exit_count += 1
        resolve_exit()
      },
    })
    await client.start()

    const crashed = client.request(thumbnail_job('crash')).then(
      () => null,
      (error: unknown) => error,
    )
    const crash_error = await crashed
    expect(crash_error).toBeInstanceOf(ImageWorkerExitedError)
    await exited

    // The supervisor is now in its restart backoff: remember the latest C for
    // the replacement worker and wait for its configure handshake.
    client.set_concurrency(1)
    const result = as_thumbnail(await client.request(thumbnail_job('after-restart')))
    expect(result.width).toBe(1)
    expect(result.height).toBe(2)
    expect(exit_count).toBe(1)

    const log = await read_log()
    expect(starts_in(log)).toBe(2)
    expect(log.match(/configure:1\b/g)).toHaveLength(1)
  })

  test('IPC disconnect rejects in-flight work and waits for a restart instead of spinning', async () => {
    let exit_count = 0
    let resolve_activity!: () => void
    const activity_seen = new Promise<void>(resolve => {
      resolve_activity = resolve
    })
    const client = make_client({
      onActivity: active => {
        if (active === 1) resolve_activity()
      },
      onWorkerExit: () => {
        exit_count += 1
      },
    })
    await client.start()

    const in_flight = client.request(thumbnail_job('disconnect-delayed')).then(
      () => null,
      (error: unknown) => error,
    )
    await activity_seen
    await delay(20)
    // The channel is gone, but the child process may not have emitted `exit`
    // yet. This request must wait for the replacement, not spin on ready.
    const after_restart = client.request(thumbnail_job('after-disconnect')).then(
      result => ({ result, error: null }),
      (error: unknown) => ({ result: null, error }),
    )

    expect(await in_flight).toBeInstanceOf(ImageWorkerExitedError)
    let attempt = await after_restart
    if (attempt.error !== null) {
      expect(attempt.error).toBeInstanceOf(ImageWorkerExitedError)
      attempt = {
        result: await client.request(thumbnail_job('after-disconnect')),
        error: null,
      }
    }
    const result = as_thumbnail(attempt.result!)
    expect(result.width).toBe(4)
    expect(result.height).toBe(3)
    expect(exit_count).toBe(1)
    expect(starts_in(await read_log())).toBe(2)
  })

  test('an ordinary conversion failure is returned without exiting or restarting the worker', async () => {
    let exit_count = 0
    const client = make_client({
      onWorkerExit: () => {
        exit_count += 1
      },
    })
    await client.start()

    const failure = await client.request(thumbnail_job('ordinary-error')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(ImageWorkerExitedError)
    expect((failure as Error).message).toContain('fixture conversion failed')

    const result = as_thumbnail(await client.request(thumbnail_job('normal')))
    expect(result.width).toBe(4)
    await delay(150)
    expect(exit_count).toBe(0)
    expect(starts_in(await read_log())).toBe(1)
  })

  test('stop rejects pending work and closing is final', async () => {
    const client = make_client()
    await client.start()

    const hanging = client.request(thumbnail_job('hang')).then(
      () => null,
      (error: unknown) => error,
    )
    await delay(30)
    await client.stop()
    expect(await hanging).toBeInstanceOf(ImageWorkerClosedError)
    await expect(client.start()).rejects.toBeInstanceOf(ImageWorkerClosedError)
    await expect(client.request(thumbnail_job('normal'))).rejects
      .toBeInstanceOf(ImageWorkerClosedError)

    await delay(200)
    expect(starts_in(await read_log())).toBe(1)
  })

  test('stop cancels a scheduled restart', async () => {
    let resolve_exit!: () => void
    const exited = new Promise<void>(resolve => {
      resolve_exit = resolve
    })
    const client = make_client({
      onWorkerExit: resolve_exit,
    })
    await client.start()

    const crashed = client.request(thumbnail_job('crash')).then(
      () => null,
      (error: unknown) => error,
    )
    expect(await crashed).toBeInstanceOf(ImageWorkerExitedError)
    await exited
    await client.stop()
    await delay(250)

    expect(starts_in(await read_log())).toBe(1)
  })

  test('an initial handshake failure rejects start without automatically restarting', async () => {
    process.env.TEST_IMAGE_WORKER_EXIT_BEFORE_READY = '1'
    const client = make_client()
    await expect(client.start()).rejects.toBeInstanceOf(ImageWorkerExitedError)
    await delay(200)
    expect(starts_in(await read_log())).toBe(1)

    delete process.env.TEST_IMAGE_WORKER_EXIT_BEFORE_READY
    await client.start()
    const result = as_thumbnail(await client.request(thumbnail_job('normal')))
    expect(result.width).toBe(4)
  })
})
