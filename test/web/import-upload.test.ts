import { Executor } from 'vait'
import { afterEach, expect, test, vi } from 'vitest'

import type { Item, ItemAddInput } from '../../src/shared/item'
import { requestAction } from '../../src/web/api/action'
import type { ImportDropSource } from '../../src/web/views/Import/import-drop'
import {
  upload_import_source,
  type UploadImportSourceOptions,
} from '../../src/web/views/Import/import-upload'

vi.mock('../../src/web/api/action', () => ({
  requestAction: vi.fn(),
}))

const mocked_request = vi.mocked(requestAction)

afterEach(() => {
  mocked_request.mockReset()
  vi.unstubAllGlobals()
})

function folder_source(count: number): ImportDropSource {
  return {
    kind: 'folder',
    name: 'folder',
    files: Array.from({ length: count }, (_, index) => ({
      file: new File([`content-${index}`], `${index}.txt`, { type: 'text/plain' }),
      relative_path: `${index}.txt`,
    })),
  }
}

function install_mocks({
  fail_index = null,
  delay = async (index: number) => {
    await new Promise(resolve => setTimeout(resolve, (4 - (index % 4)) * 5))
  },
}: {
  fail_index?: number | null
  delay?: (index: number) => Promise<void>
}) {
  let active = 0
  let max_active = 0
  const deleted: number[] = []
  const parents = new Map<string, ItemAddInput & { children?: number[] }>()

  mocked_request.mockImplementation((async (action: string, payload?: unknown) => {
    if (action === 'deleteItemRecursive') {
      deleted.push(payload as number)
      return { message: 'done', deleted_ids: [payload] }
    }
    if (action !== 'addItem') {
      throw new Error(`unexpected action ${action}`)
    }
    const input = payload as ItemAddInput & { children?: number[] }
    if (input.role === 'entity') {
      parents.set(input.title, input)
      return {
        id: 900,
        role: 'entity',
        kind: input.kind,
        title: input.title,
        attributes: input.attributes ?? {},
        tags: input.tags ?? [],
        children: input.children ?? [],
      } as unknown as Item
    }
    const index = Number(input.title.replace(/\.txt$/, ''))
    return {
      id: 100 + index,
      role: input.role,
      kind: null,
      title: input.title,
      attributes: input.attributes ?? {},
      tags: input.tags ?? [],
      children: [],
    } as unknown as Item
  }) as never)

  const fetch_mock = vi.fn(async (_url: unknown, init?: RequestInit) => {
    active += 1
    max_active = Math.max(max_active, active)
    const form = init?.body as FormData
    const file = form.get('file') as File
    const index = Number(file.name.replace(/\.txt$/, ''))
    try {
      await delay(index)
      if (fail_index === index) {
        throw new Error(`upload failed ${index}`)
      }
      return new Response(JSON.stringify({
        id: `blob-${index}`,
        size: 1,
        mime: 'text/plain',
        width: null,
        height: null,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    } finally {
      active -= 1
    }
  })
  vi.stubGlobal('fetch', fetch_mock)

  return {
    deleted,
    parents,
    fetch_mock,
    max_active: () => max_active,
  }
}

const folder_options = (
  source: ImportDropSource,
  execute?: UploadImportSourceOptions['execute'],
): UploadImportSourceOptions => ({
  file_tags: source.files.map(() => []),
  top_level_tags: [],
  execute,
})

test('folder uploads share one Executor and preserve source order for children', async () => {
  const source = folder_source(4)
  const state = install_mocks({})
  const executor = Executor({ capacity: 2 })
  const progress: Array<{ done: number; total: number }> = []

  const result = await upload_import_source(
    source,
    folder_options(source, executor),
    value => progress.push(value),
  )

  expect(state.max_active()).toBe(2)
  expect(progress.at(-1)).toEqual({ done: 4, total: 4 })
  expect(state.parents.get('folder')?.children).toEqual([100, 101, 102, 103])
  expect(new Set(result.item_ids)).toEqual(new Set([100, 101, 102, 103, 900]))
})

test('separate dropped folders share the same concurrency limit', async () => {
  const first = folder_source(3)
  const second = { ...folder_source(3), name: 'other' }
  const state = install_mocks({})
  const executor = Executor({ capacity: 2 })

  await Promise.all([
    upload_import_source(first, folder_options(first, executor)),
    upload_import_source(second, folder_options(second, executor)),
  ])

  expect(state.max_active()).toBe(2)
  expect(state.parents.get('folder')?.children).toEqual([100, 101, 102])
  expect(state.parents.get('other')?.children).toEqual([100, 101, 102])
})

test('a failed file waits for in-flight siblings, skips queued work, and cleans up', async () => {
  const source = folder_source(4)
  const state = install_mocks({
    fail_index: 1,
    delay: async index => {
      await new Promise(resolve => setTimeout(resolve, index === 1 ? 0 : 20))
    },
  })
  const executor = Executor({ capacity: 2 })

  await expect(upload_import_source(
    source,
    folder_options(source, executor),
  )).rejects.toThrow('upload failed 1')

  expect(state.fetch_mock.mock.calls.length).toBeLessThanOrEqual(4)
  expect(state.parents.size).toBe(0)
  // File 1 failed before creating an item; queued files 2 and 3 never start.
  expect(state.deleted).toEqual([100])
})
