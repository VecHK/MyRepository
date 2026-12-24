import { describe, expect, test } from 'vitest'

import type { Attributes } from '../../src/server/core/Attributes'
import type { FileID } from '../../src/server/core/File'
import { itemID, type Item, type ItemID } from '../../src/server/core/Item'
import { tagID, type Tag, type TagID } from '../../src/server/core/Tag'
import {
  attributes_for_v3,
  build_migration_plan,
  execute_v3_migration,
  legacy_v2_entity_kind,
  type V2MigrationSource,
} from '../../src/web/views/RepositoryMigration/migration'
import {
  normalize_v3_repository_url,
  V3MigrationClient,
  type FetchLike,
  type V3AddItemInput,
  type V3MigrationTarget,
} from '../../src/web/views/RepositoryMigration/v3-client'

function fileid(value: string): FileID { return value as FileID }
function tag(id: number): TagID { return tagID(id) }

function item(
  id: number,
  original: Item['original'],
  options: { title?: string; attributes?: Attributes; tags?: number[] } = {},
): Item {
  return {
    id: itemID(id),
    title: options.title ?? `item-${id}`,
    attributes: options.attributes ?? {},
    tags: (options.tags ?? []) as TagID[],
    original,
    cover: null,
    cover_width: 0,
    cover_height: 0,
    parent: null,
    release_date: null,
    create_date: new Date(0),
    update_date: new Date(0),
  }
}

function source_from(rows: Item[], files = new Map<string, Blob>(), tags = new Map<number, Tag>()): V2MigrationSource {
  const by_id = new Map(rows.map(row => [Number(row.id), row]))
  return {
    load_items: async ids => ids.flatMap(id => {
      const row = by_id.get(Number(id))
      return row === undefined ? [] : [row]
    }),
    load_file: async id => {
      const file = files.get(String(id))
      if (file === undefined) throw new Error(`missing file ${String(id)}`)
      return file
    },
    load_tag: async id => {
      const value = tags.get(Number(id))
      if (value === undefined) throw new Error(`missing tag ${String(id)}`)
      return value
    },
  }
}

describe('v2 → v3 field mapping', () => {
  test('removes only top-level book_texture without mutating the source attributes', () => {
    const original: Attributes = {
      page_direction: 'rtl',
      nested: { book_texture: 'kept' },
      book_texture: { version: 2, mode: 'complete' },
    }
    const result = attributes_for_v3(original)
    expect(result).toEqual({ page_direction: 'rtl', nested: { book_texture: 'kept' } })
    expect('book_texture' in result).toBe(false)
    expect('book_texture' in original).toBe(true)
  })

  test('uses the v3 legacy importer kinds for null-original entities', () => {
    expect(legacy_v2_entity_kind({ listing: '{}' })).toBe('saved-query')
    expect(legacy_v2_entity_kind({ steps: '[]' })).toBe('import-option')
    expect(legacy_v2_entity_kind({ import_whiteboard: {} })).toBe('import-option')
    expect(legacy_v2_entity_kind({ queries: [] })).toBe('repository-options')
    expect(legacy_v2_entity_kind({ some_note: 'x' })).toBeNull()
  })
})

describe('subtree planning', () => {
  const rows = [
    item(1, [2, 3] as unknown as Item['original'], { tags: [10] }),
    item(2, [4] as unknown as Item['original'], { tags: [10] }),
    item(3, fileid('3.txt'), { tags: [11] }),
    item(4, fileid('4.jpg')),
  ]

  test('walks descendants, deduplicates selected descendants and returns postorder', async () => {
    const plan = await build_migration_plan([itemID(1), itemID(2)], source_from(rows))
    expect(plan.root_ids).toEqual([1])
    expect(plan.nodes.map(node => node.item.id)).toEqual([4, 2, 3, 1])
    expect(plan.nodes.map(node => node.entity_kind)).toEqual([null, 'manga', null, 'manga'])
    expect(plan.tag_ids).toEqual([10, 11])
  })

  test('rejects missing children, cyclic references, duplicate child entries and shared children', async () => {
    await expect(build_migration_plan([itemID(1)], source_from(rows.slice(0, 1))))
      .rejects.toThrow(/缺少/)

    const cyclic = [
      item(1, [2] as unknown as Item['original']),
      item(2, [1] as unknown as Item['original']),
    ]
    await expect(build_migration_plan([itemID(1)], source_from(cyclic))).rejects.toThrow(/循环|孤立/)

    const duplicate = [item(1, [2, 2] as unknown as Item['original']), item(2, fileid('2.jpg'))]
    await expect(build_migration_plan([itemID(1)], source_from(duplicate))).rejects.toThrow(/重复包含/)

    const shared = [
      item(1, [2, 3] as unknown as Item['original']),
      item(2, [4] as unknown as Item['original']),
      item(3, [4] as unknown as Item['original']),
      item(4, fileid('4.jpg')),
    ]
    await expect(build_migration_plan([itemID(1)], source_from(shared))).rejects.toThrow(/同时被/)
  })

  test('rejects a null-original entity with no recognizable kind', async () => {
    await expect(build_migration_plan([itemID(9)], source_from([item(9, null, { attributes: { note: 'x' } })])))
      .rejects.toThrow(/无法确定.*kind/)
  })
})

describe('v3 migration execution', () => {
  const rows = [
    item(1, [2, 3] as unknown as Item['original'], {
      title: 'root', tags: [10], attributes: { page_direction: 'rtl', book_texture: { mode: 'x' } },
    }),
    item(2, [4] as unknown as Item['original'], { title: 'chapter', tags: [10] }),
    item(3, fileid('3.txt'), { title: 'notes', tags: [11], attributes: { book_texture: { mode: 'x' } } }),
    item(4, fileid('4.jpg'), { title: 'page' }),
  ]
  const tags = new Map<number, Tag>([
    [10, { id: tagID(10), name: 'type/manga', attributes: {} }],
    [11, { id: tagID(11), name: 'color/red', attributes: {} }],
  ])
  const files = new Map<string, Blob>([
    ['3.txt', new Blob(['notes'])],
    ['4.jpg', new Blob(['image'])],
  ])

  test('verifies first, reuses tag names, uploads leaves, and builds children in original order', async () => {
    const calls: string[] = []
    const payloads: V3AddItemInput[] = []
    let next_item = 900
    let next_tag = 700
    const target: V3MigrationTarget = {
      async verify() { calls.push('verify') },
      async get_or_create_tag(name) {
        calls.push(`tag:${name}`)
        return { id: next_tag++, title: name }
      },
      async upload_blob(_file, filename) {
        calls.push(`upload:${filename}`)
        const is_image = filename === '4.jpg'
        return {
          id: `$blob_${filename}`,
          size: is_image ? 5 : 5,
          mime: is_image ? 'image/jpeg' : 'text/plain',
          width: is_image ? 10 : null,
          height: is_image ? 20 : null,
        }
      },
      async add_item(payload) {
        calls.push(`add:${payload.title}`)
        payloads.push(payload)
        return { id: next_item++ }
      },
    }

    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))
    const report = await execute_v3_migration(plan, source_from(rows, files, tags), target)

    expect(calls[0]).toBe('verify')
    expect(calls.slice(1, 3)).toEqual(['tag:type/manga', 'tag:color/red'])
    expect(calls).toHaveLength(9)
    expect(calls.filter(call => call.startsWith('upload:'))).toEqual(['upload:4.jpg', 'upload:3.txt'])
    expect(calls.filter(call => call.startsWith('add:'))).toEqual(['add:page', 'add:chapter', 'add:notes', 'add:root'])
    expect(calls.filter(call => call === 'tag:type/manga')).toHaveLength(1)

    expect(payloads).toEqual([
      { role: 'image', blob_id: '$blob_4.jpg', title: 'page', attributes: {}, tags: [] },
      { role: 'entity', kind: 'manga', title: 'chapter', attributes: {}, tags: [700], children: [900] },
      { role: 'file', blob_id: '$blob_3.txt', title: 'notes', attributes: {}, tags: [701] },
      {
        role: 'entity', kind: 'manga', title: 'root', attributes: { page_direction: 'rtl' }, tags: [700], children: [901, 902],
      },
    ])
    expect(payloads.every(payload => !('book_texture' in payload.attributes))).toBe(true)
    expect(payloads.every(payload => !('release_date' in payload))).toBe(true)
    expect(report).toMatchObject({
      root_count: 1,
      item_count: 4,
      uploaded_count: 2,
      tag_count: 2,
      created_items: [
        { source_id: 4, target_id: 900, title: 'page' },
        { source_id: 2, target_id: 901, title: 'chapter' },
        { source_id: 3, target_id: 902, title: 'notes' },
        { source_id: 1, target_id: 903, title: 'root' },
      ],
    })
    expect(rows[0].attributes.book_texture).toEqual({ mode: 'x' })
  })

  test('a failed handshake makes no tag, blob or item write calls', async () => {
    const calls: string[] = []
    const target: V3MigrationTarget = {
      async verify() { calls.push('verify'); throw new Error('not v3') },
      async get_or_create_tag(name) { calls.push(`tag:${name}`); return { id: 1, title: name } },
      async upload_blob() { calls.push('upload'); throw new Error('unexpected') },
      async add_item() { calls.push('add'); return { id: 1 } },
    }
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))
    await expect(execute_v3_migration(plan, source_from(rows, files, tags), target)).rejects.toThrow(/not v3/)
    expect(calls).toEqual(['verify'])
  })
})

describe('v3 API client', () => {
  test('normalizes base URLs and rejects unusable forms', () => {
    expect(normalize_v3_repository_url(' http://localhost:45000/ ')).toBe('http://localhost:45000')
    expect(normalize_v3_repository_url('localhost:45000/base/')).toBe('http://localhost:45000/base')
    expect(normalize_v3_repository_url('https://example.test/app')).toBe('https://example.test/app')
    expect(() => normalize_v3_repository_url('')).toThrow()
    expect(() => normalize_v3_repository_url('ftp://example.test')).toThrow()
    expect(() => normalize_v3_repository_url('http://user:pass@example.test')).toThrow()
  })

  test('calls current master action and blob endpoints with the expected JSON/form bodies', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetcher: FetchLike = async (input, init) => {
      const url = String(input)
      requests.push({ url, init })
      if (url.endsWith('/action')) {
        const body = JSON.parse(String(init?.body)) as { action: string }
        if (body.action === 'getBlobGcStatus') return new Response(JSON.stringify({ ready: true, registered: 2 }))
        if (body.action === 'getTagIfNoexistsWillCreateIt') return new Response(JSON.stringify({ id: 7, title: 'tag' }))
        if (body.action === 'addItem') return new Response(JSON.stringify({ id: 33 }))
      }
      if (url.endsWith('/blobs')) {
        return new Response(JSON.stringify({ id: '$blob_abc', size: 3, mime: 'image/png', width: 2, height: 3 }))
      }
      return new Response('not found', { status: 404 })
    }
    const client = new V3MigrationClient('http://localhost:45000/', fetcher)
    await client.verify()
    expect(await client.get_or_create_tag('tag')).toEqual({ id: 7, title: 'tag' })
    expect(await client.upload_blob(new Blob(['abc'], { type: 'image/png' }), 'a.png')).toMatchObject({ id: '$blob_abc' })
    expect(await client.add_item({
      role: 'image', blob_id: '$blob_abc', title: 'a', attributes: {}, tags: [7],
    })).toEqual({ id: 33 })

    expect(requests.map(request => request.url)).toEqual([
      'http://localhost:45000/action',
      'http://localhost:45000/action',
      'http://localhost:45000/blobs',
      'http://localhost:45000/action',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({ action: 'getBlobGcStatus' })
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ action: 'getTagIfNoexistsWillCreateIt', payload: 'tag' })
    const form = requests[2].init?.body as FormData
    expect(form.get('file')?.constructor.name).toBe('File')
    expect((form.get('file') as File).name).toBe('a.png')
    expect(JSON.parse(String(requests[3].init?.body))).toMatchObject({
      action: 'addItem', payload: { role: 'image', blob_id: '$blob_abc', title: 'a', tags: [7] },
    })
  })

  test('a non-v3 target fails the handshake without being treated as an addItem error', async () => {
    const fetcher: FetchLike = async () => new Response(JSON.stringify({ message: 'unknown ACTION' }), { status: 400 })
    await expect(new V3MigrationClient('http://localhost:45001', fetcher).verify()).rejects.toThrow(/无法连接 v3 repository API/)
  })
})
