/** Maximum number of whole image-conversion jobs waiting in the main-process queue. */
export const IMAGE_QUEUE_MAX_WAITING = 1024

/** One automatic retry is allowed when a worker exits while a job is in flight. */
export const IMAGE_WORKER_MAX_JOB_RETRIES = 1

export const IMAGE_WORKER_RESTART_BACKOFF_MS = [100, 250, 500, 1000, 2000, 5000] as const

export const SHARP_CONCURRENCY_MIN = 1
export const SHARP_CONCURRENCY_MAX = 4
export const SHARP_CONCURRENCY_INITIAL = 4
export const SHARP_CONCURRENCY_CHECK_INTERVAL_MS = 10_000
