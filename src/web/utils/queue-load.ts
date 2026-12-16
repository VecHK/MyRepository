import { useId, useMemo } from 'react'
import useSWR from 'swr'
import { createImageQueue, type ImageLoadResult } from './image-queue'
import download from './download'

export const global_queue = createImageQueue({
  load: async (src) => {
    const blob = await download({ url: src })
    return { blob, blobUrl: URL.createObjectURL(blob) }
  },
})

// Gallery 在 Explore 的可见性 hook 中按首屏排序后再启动队列；
// 当前仓库还没有那套优先级调度，沿用原先自动开始加载的行为。
global_queue.startWorking()

function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('reader.result !== "string"'))
      }
    }
    reader.readAsDataURL(blob)
    reader.onerror = reject
  })
}

const __swr_cfg = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  shouldRetryOnError: false,
}

async function loadImage(src: string, priority?: number): Promise<ImageLoadResult> {
  const result = await global_queue.send(src, priority).getResult()
  if (result.scene === 'done') {
    return result.return_value
  } else if (result.scene === 'processor_failure') {
    throw result.error
  } else {
    throw new Error(`image queue: ${result.scene}`)
  }
}

/** 兼容旧调用方：沿用原来的 { blob, blobUrl } Promise 返回。 */
export function globalQueueLoad(src: string, priority?: number): Promise<ImageLoadResult> {
  return loadImage(src, priority)
}

export function useQueueload(loadsrc: string | undefined, need_base64_url: boolean = false) {
  const id = useId()
  const has_src = loadsrc !== undefined && loadsrc.trim().length > 0
  const res = useSWR(has_src ? `${id}-${loadsrc}-${need_base64_url}` : null, async () => {
    const { blob, blobUrl } = await loadImage(loadsrc || '')
    return need_base64_url ? await blobToBase64(blob) : blobUrl
  }, __swr_cfg)

  const status = useMemo(() => {
    if (res.isLoading || res.isValidating) {
      return 'LOADING'
    } else if (res.error) {
      return 'FAILURE'
    } else if (res.data) {
      return 'LOADED'
    } else {
      return 'NONE'
    }
  }, [res.data, res.error, res.isLoading, res.isValidating])

  const url = useMemo(() => res.data || '', [res.data])

  const retry = res.mutate

  return [ status, url, retry ] as const
}
