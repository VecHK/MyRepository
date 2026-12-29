import { describe, expect, test } from 'vitest'

import {
  SharpConcurrencyController,
  type SharpConcurrencyLoad,
} from '../../../src/server/image-processing/concurrency-controller'

type TimerHandle = ReturnType<typeof setTimeout>

class FakeClock {
  now = 0
  private next_id = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()

  readonly setTimeout = (callback: () => void, delay: number): TimerHandle => {
    const id = this.next_id
    this.next_id += 1
    this.timers.set(id, { at: this.now + delay, callback })
    return id as unknown as TimerHandle
  }

  readonly clearTimeout = (handle: TimerHandle): void => {
    this.timers.delete(handle as unknown as number)
  }

  advance(ms: number): void {
    const target = this.now + ms
    for (;;) {
      let next: { id: number; at: number; callback: () => void } | null = null
      for (const [id, timer] of this.timers) {
        if (timer.at > target) continue
        if (next === null || timer.at < next.at) {
          next = { id, ...timer }
        }
      }
      if (next === null) break
      this.timers.delete(next.id)
      this.now = next.at
      next.callback()
    }
    this.now = target
  }
}

function setup(initial_load: SharpConcurrencyLoad = {
  hasProcessing: false,
  hasBacklog: true,
}) {
  const clock = new FakeClock()
  let load = initial_load
  const applied: number[] = []
  const controller = new SharpConcurrencyController({
    getLoad: () => load,
    apply: concurrency => applied.push(concurrency),
    now: () => clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  })
  return {
    clock,
    controller,
    applied,
    setLoad: (next: SharpConcurrencyLoad) => {
      load = next
    },
  }
}

describe('SharpConcurrencyController', () => {
  test('drops immediately on a low-to-high operation rise; cooldown ignores another rise without queuing it', () => {
    const { clock, controller, applied } = setup()
    controller.start()
    expect(controller.concurrency).toBe(4)

    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    expect(applied).toEqual([3])

    // Staying high does not trigger another drop.
    controller.report_active_operations(4)
    expect(controller.concurrency).toBe(3)

    // A rise inside the cooldown is dropped, not remembered.
    clock.advance(5_000)
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    expect(applied).toEqual([3])

    // Falling low and rising again is a fresh edge once the cooldown has passed.
    clock.advance(5_000)
    controller.report_active_operations(4)
    expect(controller.concurrency).toBe(3)
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(2)
    expect(applied).toEqual([3, 2])
    controller.stop()
  })

  test('a periodic no-op at the upper bound does not reset the adjustment cooldown', () => {
    const { clock, controller, applied, setLoad } = setup({
      hasProcessing: false,
      hasBacklog: false,
    })
    controller.start()

    clock.advance(10_000)
    expect(controller.concurrency).toBe(4)
    expect(applied).toEqual([])

    clock.advance(500)
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    expect(applied).toEqual([3])

    setLoad({ hasProcessing: false, hasBacklog: true })
    clock.advance(9_999)
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    clock.advance(1)
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(2)
    expect(applied).toEqual([3, 2])
    controller.stop()
  })

  test('periodic checks lower for processing plus backlog and raise whenever there is no backlog', () => {
    const { clock, controller, applied, setLoad } = setup({
      hasProcessing: true,
      hasBacklog: true,
    })
    controller.start()

    clock.advance(10_000)
    clock.advance(10_000)
    expect(controller.concurrency).toBe(2)
    expect(applied).toEqual([3, 2])

    // Waiting work without a processing job is held steady.
    setLoad({ hasProcessing: false, hasBacklog: true })
    clock.advance(10_000)
    expect(controller.concurrency).toBe(2)
    expect(applied).toEqual([3, 2])

    // No backlog raises even while processing is still active.
    setLoad({ hasProcessing: true, hasBacklog: false })
    clock.advance(10_000)
    clock.advance(10_000)
    expect(controller.concurrency).toBe(4)
    expect(applied).toEqual([3, 2, 3, 4])

    // Floor and ceiling are clamped; repeated no-op checks keep scheduling.
    setLoad({ hasProcessing: true, hasBacklog: true })
    clock.advance(30_000)
    expect(controller.concurrency).toBe(1)
    clock.advance(10_000)
    expect(controller.concurrency).toBe(1)
    expect(applied).toEqual([3, 2, 3, 4, 3, 2, 1])

    // Fully idle also recovers one step at a time, including from the floor.
    setLoad({ hasProcessing: false, hasBacklog: false })
    clock.advance(10_000)
    clock.advance(10_000)
    clock.advance(10_000)
    expect(controller.concurrency).toBe(4)
    expect(applied).toEqual([3, 2, 3, 4, 3, 2, 1, 2, 3, 4])
    controller.stop()
  })

  test('worker exit resets active operations while keeping concurrency, cooldown and the periodic timer', () => {
    const { clock, controller, applied, setLoad } = setup({
      hasProcessing: true,
      hasBacklog: true,
    })
    controller.start()
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    expect(applied).toEqual([3])

    controller.reset_active_operations()
    expect(controller.active_count).toBe(0)
    expect(controller.concurrency).toBe(3)

    // The next worker's rise still observes the cooldown from the last change.
    clock.advance(5_000)
    controller.report_active_operations(1)
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    expect(applied).toEqual([3])

    // The timer from that last change also survived the worker exit.
    setLoad({ hasProcessing: false, hasBacklog: false })
    clock.advance(5_000)
    expect(controller.concurrency).toBe(4)
    expect(applied).toEqual([3, 4])
    controller.stop()
  })

  test('ignores activity before start and can stop without changing concurrency', () => {
    const { clock, controller, applied } = setup()
    controller.report_active_operations(1)
    expect(controller.concurrency).toBe(4)
    expect(applied).toEqual([])

    controller.start()
    controller.report_active_operations(2)
    expect(controller.concurrency).toBe(3)
    controller.stop()
    clock.advance(30_000)
    expect(controller.concurrency).toBe(3)
    expect(applied).toEqual([3])
  })
})
