import { afterEach, describe, expect, it, vi } from 'vitest'
import { createImageQueue, type ImageLoadResult } from '../../src/web/utils/image-queue'

function createControlledLoad() {
  const calls: Array<{
    src: string
    resolve(result: ImageLoadResult): void
    reject(error: unknown): void
  }> = []

  function load(src: string): Promise<ImageLoadResult> {
    let resolve!: (result: ImageLoadResult) => void
    let reject!: (error: unknown) => void
    const settled = new Promise<ImageLoadResult>((yes, no) => {
      resolve = yes
      reject = no
    })
    calls.push({ src, resolve, reject })
    return settled
  }

  return {
    calls,
    load,
    started: () => calls.map(call => call.src),
  }
}

function resultOf(src: string): ImageLoadResult {
  return { blob: new Blob([src]), blobUrl: `blob:${src}` }
}

const flush = () => Promise.resolve()

describe('image queue', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts nothing before startWorking and caps concurrency', async () => {
    const { calls, load, started } = createControlledLoad()
    const queue = createImageQueue({ load, capacity: 2 })

    const a = queue.send('a')
    const b = queue.send('b')
    const c = queue.send('c')
    expect(started()).toEqual([])

    queue.startWorking()
    expect(started()).toEqual(['a', 'b'])

    calls[0]!.resolve(resultOf('a'))
    await a.getResult()
    await flush()
    expect(started()).toEqual(['a', 'b', 'c'])

    calls[1]!.resolve(resultOf('b'))
    calls[2]!.resolve(resultOf('c'))
    await Promise.all([b.getResult(), c.getResult()])
    expect(queue.isLoading()).toBe(false)
  })

  it('runs waiting tasks by priority and keeps FIFO on ties', async () => {
    const { calls, load, started } = createControlledLoad()
    const queue = createImageQueue({ load, capacity: 1 })

    const a = queue.send('a')
    const b = queue.send('b')
    const c = queue.send('c')
    queue.send('c', 10)

    queue.startWorking()
    expect(started()).toEqual(['c'])

    calls[0]!.resolve(resultOf('c'))
    await c.getResult()
    await flush()
    expect(started()).toEqual(['c', 'a'])

    calls[1]!.resolve(resultOf('a'))
    await a.getResult()
    await flush()
    expect(started()).toEqual(['c', 'a', 'b'])

    calls[2]!.resolve(resultOf('b'))
    await b.getResult()
  })

  it('reorders a task that is still waiting', async () => {
    const { calls, load, started } = createControlledLoad()
    const queue = createImageQueue({ load, capacity: 1 })

    const a = queue.send('a')
    const b = queue.send('b')
    queue.send('a', 10)

    queue.startWorking()
    expect(started()).toEqual(['a'])

    calls[0]!.resolve(resultOf('a'))
    await a.getResult()
    await flush()
    expect(started()).toEqual(['a', 'b'])

    calls[1]!.resolve(resultOf('b'))
    await b.getResult()
  })

  it('dedupes the same url in flight and reuses the processor cache', async () => {
    const { calls, load } = createControlledLoad()
    const queue = createImageQueue({ load, capacity: 1 })

    const first = queue.send('same')
    const second = queue.send('same')
    expect(second).toBe(first)

    queue.startWorking()
    expect(calls.length).toBe(1)

    calls[0]!.resolve(resultOf('same'))
    const [first_result, second_result] = await Promise.all([
      first.getResult(),
      second.getResult(),
    ])
    expect(first_result).toEqual({ scene: 'done', return_value: resultOf('same') })
    expect(second_result).toEqual(first_result)
    await flush()

    const cached = queue.send('same')
    await cached.getResult()
    expect(calls.length).toBe(1)
  })

  it('turns a processor failure into a result and allows a retry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { calls, load } = createControlledLoad()
    const queue = createImageQueue({ load, capacity: 1 })

    const first = queue.send('bad')
    queue.startWorking()
    const error = new Error('network down')
    calls[0]!.reject(error)

    const result = await first.getResult()
    expect(result.scene).toBe('processor_failure')
    if (result.scene === 'processor_failure') {
      expect(result.error).toBe(error)
    }
    await flush()
    expect(queue.isLoading()).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)

    const retry = queue.send('bad')
    expect(calls.length).toBe(2)
    calls[1]!.resolve(resultOf('bad'))
    const retry_result = await retry.getResult()
    expect(retry_result.scene).toBe('done')
  })

  it('reports loading while tasks are waiting or processing', async () => {
    const { calls, load } = createControlledLoad()
    const queue = createImageQueue({ load })

    expect(queue.isLoading()).toBe(false)

    const sent = queue.send('a')
    expect(queue.isLoading()).toBe(true)

    queue.startWorking()
    expect(queue.isLoading()).toBe(true)

    calls[0]!.resolve(resultOf('a'))
    await sent.getResult()
    await flush()
    expect(queue.isLoading()).toBe(false)
  })
})
