import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { itemID, parseRawItem } from '../../src/server/core/Item'
import type { Item_raw } from '../../src/server/core/Item'
import { requestAction } from '../../src/web/api/action'
import {
  start_download_item_as_tar,
  type TarDownloadProgress,
  type TarDownloadTask,
} from '../../src/web/views/Library/shared/download'
import { initPlainRawItem } from '../server/common'

vi.mock('../../src/web/api/action', () => ({
  requestAction: vi.fn(),
  fileId2Url: (file_id: string) => `/files/${file_id}`,
}))

const mocked_request = vi.mocked(requestAction)

type PendingFetch = {
  resolve: (data?: string) => void
  reject: (error: unknown) => void
}

function install_fetch_controller() {
  const pending: PendingFetch[] = []
  let in_flight = 0
  let max_in_flight = 0

  const fetch_mock = vi.fn((_url: string, init?: RequestInit) => (
    new Promise<Response>((resolve, reject) => {
      let settled = false
      const finish = () => {
        if (settled) {
          return false
        }
        settled = true
        in_flight -= 1
        return true
      }
      in_flight += 1
      max_in_flight = Math.max(max_in_flight, in_flight)
      pending.push({
        resolve(data = 'data') {
          if (finish()) {
            resolve(new Response(new Blob([data])))
          }
        },
        reject(error) {
          if (finish()) {
            reject(error)
          }
        },
      })
      const signal = init?.signal
      const on_abort = () => {
        if (finish()) {
          reject(new DOMException('aborted', 'AbortError'))
        }
      }
      if (signal?.aborted) {
        on_abort()
      } else {
        signal?.addEventListener('abort', on_abort, { once: true })
      }
    })
  ))
  vi.stubGlobal('fetch', fetch_mock)
  return {
    pending,
    fetch_mock,
    get in_flight() { return in_flight },
    get max_in_flight() { return max_in_flight },
  }
}

function install_download_dom() {
  const link = {
    href: '',
    download: '',
    rel: '',
    click: vi.fn(),
    remove: vi.fn(),
  }
  const create_element = vi.fn(() => link)
  const append_child = vi.fn()
  const create_object_url = vi.fn(() => 'blob:download-test')
  vi.stubGlobal('document', {
    createElement: create_element,
    body: { appendChild: append_child },
  })
  vi.stubGlobal('window', {
    setTimeout: (callback: () => void) => {
      callback()
      return 1
    },
  })
  vi.stubGlobal('URL', {
    createObjectURL: create_object_url,
    revokeObjectURL: vi.fn(),
  })
  return { link, create_element, append_child, create_object_url }
}

function make_fixture(child_count: number) {
  const children: Item_raw[] = Array.from({ length: child_count }, (_, index) => ({
    ...initPlainRawItem(index + 2),
    title: `File ${index + 1}`,
    original: `file-${index + 1}.jpg` as never,
  }))
  const root_raw: Item_raw = {
    ...initPlainRawItem(1),
    title: 'Root',
    original: children.map(child => itemID(child.id)),
  }
  const root = parseRawItem(root_raw)
  mocked_request.mockImplementation((async (action: string, ids?: number[]) => {
    if (action !== 'getItems') {
      return []
    }
    return (ids ?? []).map(id => children.find(child => child.id === id))
  }) as never)
  return root
}

async function wait_for(predicate: () => boolean, timeout_ms = 1000) {
  const started_at = Date.now()
  while (!predicate()) {
    if (Date.now() - started_at > timeout_ms) {
      throw new Error('wait_for timeout')
    }
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

async function settle() {
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('start_download_item_as_tar', () => {
  beforeEach(() => {
    mocked_request.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('downloads with bounded concurrency and reports progress through packing and done', async () => {
    const fetch_control = install_fetch_controller()
    const dom = install_download_dom()
    const root = make_fixture(4)
    const progress: TarDownloadProgress[] = []

    const task = start_download_item_as_tar(root, {
      concurrency: 2,
      on_progress: next => progress.push(next),
    }) as TarDownloadTask
    expect(task).not.toBeNull()
    expect(start_download_item_as_tar(root)).toBeNull()

    await wait_for(() => fetch_control.pending.length === 2)
    expect(fetch_control.max_in_flight).toBe(2)
    expect(fetch_control.in_flight).toBe(2)

    fetch_control.pending[0].resolve('a')
    await wait_for(() => fetch_control.pending.length === 3)
    expect(fetch_control.max_in_flight).toBe(2)

    task.set_concurrency(1)
    fetch_control.pending[1].resolve('b')
    await settle()
    expect(fetch_control.pending.length).toBe(3)

    fetch_control.pending[2].resolve('c')
    await wait_for(() => fetch_control.pending.length === 4)
    fetch_control.pending[3].resolve('d')
    await task.promise

    expect(fetch_control.max_in_flight).toBe(2)
    expect(progress[0]).toEqual({ phase: 'collecting', completed: 0, total: 0 })
    expect(progress.at(-1)).toEqual({ phase: 'done', completed: 4, total: 4 })
    expect(progress.some(item => item.phase === 'packing')).toBe(true)
    expect(progress.filter(item => item.phase === 'downloading').map(item => item.completed))
      .toEqual([0, 1, 2, 3, 4])
    expect(dom.create_element).toHaveBeenCalledWith('a')
    expect(dom.link.download).toBe('Root.tar')
    expect(dom.link.click).toHaveBeenCalledTimes(1)
    expect(dom.create_object_url).toHaveBeenCalledTimes(1)
  })

  it('aborts in-flight fetches and never triggers a download after cancel', async () => {
    const fetch_control = install_fetch_controller()
    const dom = install_download_dom()
    const root = make_fixture(4)

    const task = start_download_item_as_tar(root, {
      concurrency: 2,
    }) as TarDownloadTask
    expect(task).not.toBeNull()
    await wait_for(() => fetch_control.pending.length === 2)

    task.cancel()
    await task.promise
    await settle()

    expect(fetch_control.pending.length).toBe(2)
    expect(fetch_control.in_flight).toBe(0)
    expect(dom.create_element).not.toHaveBeenCalled()
    expect(dom.create_object_url).not.toHaveBeenCalled()
    expect(dom.link.click).not.toHaveBeenCalled()

    const restarted = start_download_item_as_tar(root, { concurrency: 1 })
    expect(restarted).not.toBeNull()
    restarted?.cancel()
    await restarted?.promise
  })
})
