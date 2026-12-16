import { Conveyor, type ConveyorSendResult, type SentTask } from 'vait'

/** 一张图片加载完成后的结果：原始 Blob 和可直接放进 <img>/background-image 的 object URL */
export type ImageLoadResult = {
  blob: Blob
  blobUrl: string
}

export const DEFAULT_IMAGE_QUEUE_CAPACITY = 5

type ImageQueueOptions = {
  load(src: string): Promise<ImageLoadResult>
  capacity?: number
}

type ImageSentTask = SentTask<ConveyorSendResult<ImageLoadResult, never>>

export type ImageQueue = Readonly<{
  send(src: string, priority?: number): ImageSentTask
  startWorking(): void
  isLoading(): boolean
}>

/**
 * 图片加载队列：Conveyor 负责并发上限和 waiting 队列，
 * 这里只补充「按 priority 重排 waiting」「同一 URL 在途去重」「缓存」。
 */
export function createImageQueue({
  load,
  capacity = DEFAULT_IMAGE_QUEUE_CAPACITY,
}: ImageQueueOptions): ImageQueue {
  // processor 只做三件事：查缓存 → 下载 → 写缓存
  const cache = new Map<string, ImageLoadResult>()
  // 同一 URL 在途时只保留一个 Conveyor 任务，多个调用方共享同一个 SentTask
  const inflight = new Map<string, ImageSentTask>()
  // priority 放在 Conveyor 外面：backlogsSorting 只能重排，不能改 payload
  const priorities = new Map<string, number>()

  const conveyor = Conveyor(async (src: string): Promise<ImageLoadResult> => {
    const cached = cache.get(src)
    if (cached !== undefined) {
      return cached
    }
    const data = await load(src)
    cache.set(src, data)
    return data
  })

  // startWorking() 之前一律暂停，send 只进 backlogs
  conveyor.setCapacity(0)

  function sortBacklogs(): void {
    conveyor.backlogsSorting(current => (
      [...current].sort((a, b) => (
        (priorities.get(b.payload) ?? 1) - (priorities.get(a.payload) ?? 1)
      ))
    ))
  }

  function send(src: string, priority?: number): ImageSentTask {
    if (priority !== undefined) {
      priorities.set(src, priority)
    }

    const running = inflight.get(src)
    if (running !== undefined) {
      // 已经在排队或下载：只更新优先级，不再发第二个任务
      sortBacklogs()
      return running
    }

    const sent = conveyor.send(src)
    inflight.set(src, sent)
    void sent.getResult().then(result => {
      if (result.scene === 'processor_failure') {
        console.warn('image queue load failure:', result.error)
      }
      inflight.delete(src)
      priorities.delete(src)
    })
    // Conveyor 不保存排序策略，每次投递后按当前 priority 重排 waiting
    sortBacklogs()
    return sent
  }

  function startWorking(): void {
    conveyor.setCapacity(capacity)
  }

  function isLoading(): boolean {
    return conveyor.getBacklogs().length > 0 || conveyor.getProcessing().length > 0
  }

  return {
    send,
    startWorking,
    isLoading,
  }
}
