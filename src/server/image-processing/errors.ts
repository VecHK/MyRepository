export class ImageQueueFullError extends Error {
  readonly status = 429
  readonly retryAfterSeconds = 1

  constructor(message = '图片转换队列已满，请稍后重试') {
    super(message)
    this.name = 'ImageQueueFullError'
  }
}

export class ImageWorkerUnavailableError extends Error {
  readonly status = 503

  constructor(message = '图片转换服务暂时不可用，请稍后重试') {
    super(message)
    this.name = 'ImageWorkerUnavailableError'
  }
}

/** Transport-level failure caused by the worker process going away mid-request. */
export class ImageWorkerExitedError extends Error {
  constructor(message = '图片 worker 进程已退出') {
    super(message)
    this.name = 'ImageWorkerExitedError'
  }
}

export class ImageWorkerClosedError extends Error {
  constructor(message = '图片 worker 已关闭') {
    super(message)
    this.name = 'ImageWorkerClosedError'
  }
}
