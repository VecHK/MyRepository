import {
  SHARP_CONCURRENCY_CHECK_INTERVAL_MS,
  SHARP_CONCURRENCY_INITIAL,
  SHARP_CONCURRENCY_MAX,
  SHARP_CONCURRENCY_MIN,
} from './constants'

export type SharpConcurrencyLoad = {
  hasProcessing: boolean
  hasBacklog: boolean
}

type TimerHandle = ReturnType<typeof setTimeout>

export type SharpConcurrencyChange = {
  previous: number
  current: number
  reason: 'concurrency-rise' | 'backlog' | 'no-backlog'
}

export type SharpConcurrencyControllerOptions = {
  min?: number
  max?: number
  initial?: number
  intervalMs?: number
  getLoad: () => SharpConcurrencyLoad
  apply: (concurrency: number) => void
  now?: () => number
  setTimeout?: (callback: () => void, delayMs: number) => TimerHandle
  clearTimeout?: (timer: TimerHandle) => void
  onChange?: (change: SharpConcurrencyChange) => void
}

export class SharpConcurrencyController {
  private readonly min: number
  private readonly max: number
  private readonly intervalMs: number
  private readonly getLoad: () => SharpConcurrencyLoad
  private readonly apply: (concurrency: number) => void
  private readonly now: () => number
  private readonly setTimeoutImpl: (callback: () => void, delayMs: number) => TimerHandle
  private readonly clearTimeoutImpl: (timer: TimerHandle) => void
  private readonly onChange?: (change: SharpConcurrencyChange) => void

  private current: number
  private activeSharpOperations = 0
  private lastAdjustmentAt: number | null = null
  private timer: TimerHandle | null = null
  private started = false

  constructor(options: SharpConcurrencyControllerOptions) {
    this.min = options.min ?? SHARP_CONCURRENCY_MIN
    this.max = options.max ?? SHARP_CONCURRENCY_MAX
    this.intervalMs = options.intervalMs ?? SHARP_CONCURRENCY_CHECK_INTERVAL_MS
    this.current = options.initial ?? SHARP_CONCURRENCY_INITIAL
    if (this.current < this.min || this.current > this.max) {
      throw new RangeError('Sharp 初始并发不在允许范围内')
    }
    this.getLoad = options.getLoad
    this.apply = options.apply
    this.now = options.now ?? Date.now
    this.setTimeoutImpl = options.setTimeout ?? ((callback, delay) => setTimeout(callback, delay))
    this.clearTimeoutImpl = options.clearTimeout ?? (timer => clearTimeout(timer))
    this.onChange = options.onChange
  }

  get concurrency(): number {
    return this.current
  }

  get active_count(): number {
    return this.activeSharpOperations
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.schedule_next_check()
  }

  stop(): void {
    this.started = false
    if (this.timer !== null) {
      this.clearTimeoutImpl(this.timer)
      this.timer = null
    }
  }

  /** Absolute active Sharp operation count reported by the current worker process. */
  report_active_operations(count: number): void {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError('Sharp 活跃操作数必须是非负整数')
    }
    const previous = this.activeSharpOperations
    this.activeSharpOperations = count
    if (!this.started || previous > 1 || count < 2 || this.current <= this.min) return
    if (!this.can_adjust()) return

    const next = Math.max(this.min, this.current - 1)
    this.set_concurrency(next, 'concurrency-rise')
  }

  /** Called when the worker process exits. The next worker reports from a clean slate. */
  reset_active_operations(): void {
    this.activeSharpOperations = 0
  }

  private can_adjust(): boolean {
    return this.lastAdjustmentAt === null || this.now() - this.lastAdjustmentAt >= this.intervalMs
  }

  private schedule_next_check(): void {
    if (!this.started) return
    if (this.timer !== null) this.clearTimeoutImpl(this.timer)
    this.timer = this.setTimeoutImpl(() => this.on_check(), this.intervalMs)
  }

  private on_check(): void {
    this.timer = null
    if (!this.started) return
    const load = this.getLoad()
    let next = this.current
    let reason: SharpConcurrencyChange['reason'] | null = null
    if (load.hasProcessing && load.hasBacklog) {
      next = this.current - 1
      reason = 'backlog'
    } else if (!load.hasBacklog) {
      next = this.current + 1
      reason = 'no-backlog'
    }
    next = Math.min(this.max, Math.max(this.min, next))
    if (next !== this.current) {
      this.set_concurrency(next, reason ?? 'no-backlog')
    } else {
      this.schedule_next_check()
    }
  }

  private set_concurrency(next: number, reason: SharpConcurrencyChange['reason']): void {
    if (next === this.current) return
    const previous = this.current
    this.current = next
    this.lastAdjustmentAt = this.now()
    this.apply(this.current)
    this.onChange?.({ previous, current: this.current, reason })
    if (this.started) this.schedule_next_check()
  }
}
