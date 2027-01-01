import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  itemID,
  type Item,
  type ItemID,
} from '../../src/shared/item'
import {
  REPO_EXPORT_FORMAT,
  REPO_EXPORT_VERSION,
  type RepoExportStructure,
} from '../../src/shared/repo-export'
import { requestAction } from '../../src/web/api/action'
import {
  get_download_label,
  start_download_item_as_tar,
  type TarDownloadProgress,
  type TarDownloadTask,
} from '../../src/web/views/Library/shared/download'
import { makeBlob, makeItemView } from './item-view-fixtures'

vi.mock('../../src/web/api/action', () => ({
  requestAction: vi.fn(),
  blobUrl: (blob_id: string) => `/blobs/${blob_id}`,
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
  const create_object_url = vi.fn((_blob: Blob) => 'blob:download-test')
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

function install_request_mock(items: Item[]) {
  const by_id = new Map(items.map(item => [item.id, item]))
  mocked_request.mockImplementation((async (action: string, payload?: ItemID[]) => {
    if (action === 'getItems') {
      return (payload ?? []).map(id => by_id.get(id)).filter(item => item !== undefined)
    }
    if (action === 'searchTagPage') {
      return { tags: [], has_more: false }
    }
    return []
  }) as never)
}

function make_fixture(child_count: number): Item {
  const children: Item[] = Array.from({ length: child_count }, (_, index) => makeItemView({
    id: itemID(index + 2),
    role: 'image',
    kind: null,
    title: `File ${index + 1}`,
    blob_id: `file-${index + 1}.jpg`,
    blob: makeBlob(`file-${index + 1}.jpg`),
    parent_id: itemID(1),
    order_index: index,
  }))
  const root = makeItemView({
    id: itemID(1),
    global_id: '2a74ed83-1ef2-4dc3-b5b6-5521c4409897',
    alias: 'library/root',
    title: 'Root',
    children: children.map(child => child.id),
  })
  install_request_mock([root, ...children])
  return root
}

function make_nested_fixture(): { items: Item[]; chapter: Item } {
  const root = makeItemView({
    id: itemID(1),
    title: 'Whole Tree',
    children: [itemID(2), itemID(3)],
  })
  const chapter = makeItemView({
    id: itemID(2),
    title: 'Chapter',
    children: [itemID(4)],
    parent_id: itemID(1),
    order_index: 0,
  })
  const sibling = makeItemView({
    id: itemID(3),
    role: 'image',
    kind: null,
    title: 'Sibling',
    blob_id: 'sibling.jpg',
    blob: makeBlob('sibling.jpg'),
    parent_id: itemID(1),
    order_index: 1,
  })
  const chapter_page = makeItemView({
    id: itemID(4),
    role: 'image',
    kind: null,
    title: 'Chapter page',
    blob_id: 'nested.jpg',
    blob: makeBlob('nested.jpg'),
    parent_id: itemID(2),
    order_index: 0,
  })
  const items = [root, chapter, sibling, chapter_page]
  install_request_mock(items)
  return { items, chapter }
}

type ParsedTarEntry = {
  name: string
  type: string
  data: Uint8Array
}

function parse_octal(bytes: Uint8Array, offset: number, length: number): number {
  const text = new TextDecoder().decode(bytes.subarray(offset, offset + length))
    .replace(/\0.*$/, '')
    .trim()
  return parseInt(text, 8)
}

async function parse_tar(blob: Blob): Promise<ParsedTarEntry[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const entries: ParsedTarEntry[] = []
  let offset = 0
  let pax_path: string | null = null

  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512)
    const name = new TextDecoder().decode(header.subarray(0, 100))
      .replace(/\0.*$/, '')
    const size = parse_octal(header, 124, 12)
    const type = String.fromCharCode(header[156])
    const data_start = offset + 512
    const data = bytes.subarray(data_start, data_start + size)
    offset = data_start + Math.ceil(size / 512) * 512

    if (type === 'x') {
      const match = / path=([^\n]+)\n/.exec(new TextDecoder().decode(data))
      pax_path = match?.[1] ?? null
      continue
    }
    if (type === '0' || type === '5') {
      entries.push({ name: pax_path ?? name, type, data })
      pax_path = null
    }
  }
  return entries
}

function structure_of(entries: ParsedTarEntry[]): RepoExportStructure {
  const structure_entry = entries.find(entry => entry.name === 'structure.json')
  if (structure_entry === undefined) {
    throw new Error('structure.json missing')
  }
  return JSON.parse(new TextDecoder().decode(structure_entry.data)) as RepoExportStructure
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

  it('downloads a full-tree repo archive with bounded concurrency and reports progress', async () => {
    const fetch_control = install_fetch_controller()
    const dom = install_download_dom()
    const root = make_fixture(4)
    const progress: TarDownloadProgress[] = []

    expect(get_download_label(root)).toBe('导出')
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
    expect(dom.link.download).toBe('Root.repo.tar')
    expect(dom.link.click).toHaveBeenCalledTimes(1)
    expect(dom.create_object_url).toHaveBeenCalledTimes(1)
    expect(mocked_request).toHaveBeenCalledWith('searchTagPage', {
      query: '',
      offset: 0,
      limit: 100,
    })

    const archive = dom.create_object_url.mock.calls[0]?.[0]
    expect(archive).toBeInstanceOf(Blob)
    const entries = await parse_tar(archive)
    expect(entries.map(entry => entry.name)).toEqual([
      'structure.json',
      'file_pool/',
      'file_pool/file-1.jpg',
      'file_pool/file-2.jpg',
      'file_pool/file-3.jpg',
      'file_pool/file-4.jpg',
    ])
    expect(entries[1]?.type).toBe('5')
    expect(entries[2]?.type).toBe('0')
    expect(new TextDecoder().decode(entries[2]?.data)).toBe('a')

    const structure = structure_of(entries)
    expect(structure.format).toBe(REPO_EXPORT_FORMAT)
    expect(structure.version).toBe(REPO_EXPORT_VERSION)
    expect(structure.root).toBe('item-1')
    expect(structure.items).toHaveLength(5)
    expect(structure.items[0]).toMatchObject({
      key: 'item-1',
      source_id: 1,
      global_id: root.global_id,
      alias: root.alias,
      role: 'entity',
      kind: 'manga',
      title: 'Root',
      children: ['item-2', 'item-3', 'item-4', 'item-5'],
      file: null,
    })
    expect(structure.items[1]).toMatchObject({
      key: 'item-2',
      source_id: 2,
      role: 'image',
      kind: null,
      title: 'File 1',
      file: 'file_pool/file-1.jpg',
      children: [],
    })
    expect(structure.tags).toEqual([])
  })

  it('downloads explicit attribute-only attachments once and preserves custom text', async () => {
    const fetch_control = install_fetch_controller()
    const dom = install_download_dom()
    const root = make_fixture(1)
    const link = `$blob_${'c'.repeat(64)}`
    root.attributes = { links: [link, `/blobs/${link}`], checksum: 'a'.repeat(64) }
    const task = start_download_item_as_tar(root, { concurrency: 2 })!
    await wait_for(() => fetch_control.pending.length === 2)
    for (const pending of fetch_control.pending) pending.resolve()
    await task.promise
    const entries = await parse_tar(dom.create_object_url.mock.calls[0][0])
    expect(entries.map(entry => entry.name)).toEqual([
      'structure.json', 'file_pool/', `file_pool/${link}`, 'file_pool/file-1.jpg',
    ])
    expect(structure_of(entries).items[0].attributes).toEqual(root.attributes)
  })

  it('exports the top-level ancestor tree when started from a nested chapter and names the file after that root', async () => {
    const fetch_control = install_fetch_controller()
    const dom = install_download_dom()
    const { chapter } = make_nested_fixture()

    expect(get_download_label(chapter)).toBe('导出')
    const task = start_download_item_as_tar(chapter, { concurrency: 2 }) as TarDownloadTask
    await wait_for(() => fetch_control.pending.length === 2)
    for (const pending of fetch_control.pending) {
      pending.resolve('data')
    }
    await task.promise

    expect(dom.link.download).toBe('Whole Tree.repo.tar')
    const archive = dom.create_object_url.mock.calls[0]?.[0]
    const entries = await parse_tar(archive as Blob)
    expect(entries.map(entry => entry.name)).toEqual([
      'structure.json',
      'file_pool/',
      'file_pool/nested.jpg',
      'file_pool/sibling.jpg',
    ])

    const structure = structure_of(entries)
    expect(structure.root).toBe('item-1')
    expect(structure.items.map(item => item.source_id)).toEqual([1, 2, 4, 3])
    expect(structure.items[0]?.children).toEqual(['item-2', 'item-4'])
    expect(structure.items[1]?.children).toEqual(['item-3'])
    expect(structure.items.some(item => item.title === 'Sibling')).toBe(true)
    expect(structure.items[1]).toMatchObject({
      title: 'Chapter',
      role: 'entity',
      kind: 'manga',
      file: null,
      children: ['item-3'],
    })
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
