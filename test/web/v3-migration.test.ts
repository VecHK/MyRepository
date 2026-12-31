import { describe, expect, test } from 'vitest'

import type { Attributes } from '../../src/server/core/Attributes'
import type { FileID } from '../../src/server/core/File'
import { itemID, type Item, type ItemID } from '../../src/server/core/Item'
import { tagID, type Tag, type TagID } from '../../src/server/core/Tag'
import {
  attributes_for_v3,
  build_migration_plan,
  DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE,
  execute_v2_to_v3_migration,
  execute_v3_migration,
  mark_v2_items_migrated,
  normalize_extra_migration_tags,
  V3_MIGRATION_ITEM_BATCH_SIZES,
  type MigrationPlan,
  type V2MigrationMarker,
  type V2MigrationSource,
} from '../../src/web/views/RepositoryMigration/migration'
import {
  normalize_v3_repository_url,
  V3MigrationClient,
  type V3AddItemBatchingResult,
  type V3FileID2BlobInput,
  type V3FileID2BlobResult,
  type FetchLike,
  type V3AddItemInput,
  type V3MigrationTarget,
} from '../../src/web/views/RepositoryMigration/v3-client'

function fileid(value: string): FileID { return value as FileID }
function tag(id: number): TagID { return tagID(id) }

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function wait_with_timeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} 超时`)), 2000)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function item(
  id: number,
  original: Item['original'],
  options: {
    title?: string
    attributes?: Attributes
    tags?: number[]
    create_date?: Date
    update_date?: Date
    release_date?: Date | null
  } = {},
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
    release_date: options.release_date === undefined ? null : options.release_date,
    create_date: options.create_date ?? new Date(0),
    update_date: options.update_date ?? new Date(0),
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
    fileid2path: async file_ids => file_ids.map(file_id => {
      const file = files.get(String(file_id))
      if (file === undefined) {
        return { result: 'failure' as const, cause: `missing source ${String(file_id)}` }
      }
      return {
        result: 'done' as const,
        file_id: file_id as FileID,
        path: `/v2-files/${String(file_id)}`,
      }
    }),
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

  test('sets a numeric viewed_at on the v3 copy when supplied, including zero', () => {
    const original: Attributes = {
      page_direction: 'rtl',
      nested: { book_texture: 'kept', viewed_at: 'nested-value' },
      viewed_at: 'source-value',
      book_texture: { version: 2, mode: 'complete' },
    }
    const expected_without_viewed = {
      page_direction: 'rtl',
      nested: { book_texture: 'kept', viewed_at: 'nested-value' },
      viewed_at: 'source-value',
    }

    expect(attributes_for_v3(original, 0)).toEqual({
      page_direction: 'rtl',
      nested: { book_texture: 'kept', viewed_at: 'nested-value' },
      viewed_at: 0,
    })
    const timestamp = new Date('2024-07-08T09:10:11.333Z').getTime()
    expect(attributes_for_v3(original, timestamp)).toEqual({
      page_direction: 'rtl',
      nested: { book_texture: 'kept', viewed_at: 'nested-value' },
      viewed_at: timestamp,
    })
    expect(attributes_for_v3(original)).toEqual(expected_without_viewed)
    expect(original).toEqual({
      ...expected_without_viewed,
      book_texture: { version: 2, mode: 'complete' },
    })
  })

})

describe('subtree planning', () => {
  const rows = [
    item(1, [2, 3] as unknown as Item['original'], { tags: [10] }),
    item(2, [4] as unknown as Item['original'], { tags: [10] }),
    item(3, fileid('3.txt'), { tags: [11] }),
    item(4, fileid('4.jpg')),
  ]
  const planning_tags = new Map<number, Tag>([
    [10, { id: tagID(10), name: 'type/manga', attributes: {} }],
    [11, { id: tagID(11), name: 'color/red', attributes: {} }],
  ])

  test('walks descendants, deduplicates selected descendants and returns postorder', async () => {
    const plan = await build_migration_plan([itemID(1), itemID(2)], source_from(rows, new Map(), planning_tags))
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

  test('defaults null-original entities without type tags', async () => {
    const plan = await build_migration_plan(
      [itemID(9)],
      source_from([item(9, null, { attributes: { note: 'x' } })]),
    )
    expect(plan.nodes).toHaveLength(1)
    expect(plan.nodes[0]).toMatchObject({ entity_kind: 'default', kind_from_children: false })
  })

  test('gives type/author priority over other type tags', async () => {
    const author_tags = new Map<number, Tag>([
      [22, { id: tagID(22), name: 'type/doujinshi', attributes: {} }],
      [20, { id: tagID(20), name: 'type/author', attributes: {} }],
      [21, { id: tagID(21), name: 'author/remu', attributes: {} }],
    ])
    const author = item(1812052, null, {
      title: 'remu',
      tags: [22, 20, 21],
      attributes: { rank: '⭐⭐' },
    })
    const plan = await build_migration_plan([itemID(1812052)], source_from([author], new Map(), author_tags))

    expect(plan.nodes).toHaveLength(1)
    expect(plan.nodes[0]).toMatchObject({
      entity_kind: 'author',
      kind_from_children: false,
      item: { id: 1812052, title: 'remu' },
    })
    expect(plan.tag_ids).toEqual([22, 20, 21])
  })

  test('derives container kind from the first type/* tag', async () => {
    const type_tags = new Map<number, Tag>([
      [20, { id: tagID(20), name: 'type/doujinshi', attributes: {} }],
      [21, { id: tagID(21), name: 'type/imageset', attributes: {} }],
    ])
    const source_rows = [
      item(1, [2] as unknown as Item['original'], { tags: [21, 20] }),
      item(2, fileid('2.jpg')),
    ]
    const plan = await build_migration_plan([itemID(1)], source_from(source_rows, new Map(), type_tags))
    expect(plan.nodes.find(node => Number(node.item.id) === 1)).toMatchObject({
      entity_kind: 'imageset',
      kind_from_children: false,
    })
  })

  test('limits planning tag reads to 16 concurrent requests', async () => {
    const tag_count = 40
    const concurrent_limit = 16
    const source_rows = Array.from({ length: tag_count }, (_, index) => {
      const id = index + 1
      return item(id, null, { tags: [100 + index] })
    })
    const source_tags = new Map<number, Tag>(Array.from({ length: tag_count }, (_, index) => {
      const id = 100 + index
      return [id, { id: tagID(id), name: `type/itemset${index}`, attributes: {} }]
    }))
    const source = source_from(source_rows, new Map(), source_tags)
    const load_tag = source.load_tag
    let started = 0
    let active = 0
    let peak = 0
    let waiting: Array<() => void> = []
    source.load_tag = async id => {
      started += 1
      active += 1
      peak = Math.max(peak, active)
      try {
        await new Promise<void>(resolve => {
          waiting.push(resolve)
          if (started % concurrent_limit === 0 || started === tag_count) {
            const release = waiting
            waiting = []
            for (const resume of release) resume()
          }
        })
        return await load_tag(id)
      } finally {
        active -= 1
      }
    }

    const plan = await wait_with_timeout(
      build_migration_plan(source_rows.map(row => row.id), source),
      '读取迁移标签',
    )
    expect(started).toBe(tag_count)
    expect(peak).toBe(concurrent_limit)
    expect(plan.tag_ids).toEqual([...source_tags.keys()])
  })

  test('rejects a type/* suffix that is not a valid v3 kind', async () => {
    const type_tags = new Map<number, Tag>([
      [20, { id: tagID(20), name: 'type/Imageset', attributes: {} }],
    ])
    const source_rows = [item(1, null, { tags: [20] })]
    await expect(build_migration_plan([itemID(1)], source_from(source_rows, new Map(), type_tags)))
      .rejects.toThrow(/type\/Imageset.*无法转换为合法的 v3 kind/)
  })

  test('defers gallery/default until the direct children have actual v3 roles', async () => {
    const source_rows = [
      item(1, [2, 3] as unknown as Item['original']),
      item(2, fileid('2.jpg')),
      item(3, fileid('3.jpg')),
    ]
    const plan = await build_migration_plan([itemID(1)], source_from(source_rows))
    expect(plan.nodes.find(node => Number(node.item.id) === 1)).toMatchObject({
      entity_kind: null,
      kind_from_children: true,
    })
  })

  test('rejects runtime configuration attributes in any Item', async () => {
    const author_tags = new Map<number, Tag>([
      [20, { id: tagID(20), name: 'type/author', attributes: {} }],
    ])
    for (const name of ['queries', 'listing', 'steps', 'import_whiteboard'] as const) {
      const author = item(9, null, {
        tags: [20],
        attributes: { rank: '⭐', [name]: 'runtime-config' },
      })
      await expect(build_migration_plan([itemID(9)], source_from([author], new Map(), author_tags)))
        .rejects.toThrow(new RegExp(`attributes\\.${name}`))
    }
  })
})

describe('v3 migration execution', () => {
  const PAGE_DATES = {
    create_date: new Date('2016-02-03T04:05:06.222Z'),
    update_date: new Date('2024-07-08T09:10:11.333Z'),
    release_date: new Date('2023-06-07T08:09:10.111Z'),
  }
  const CHAPTER_DATES = {
    create_date: new Date('2017-01-02T03:04:05.006Z'),
    update_date: new Date('2022-03-04T05:06:07.890Z'),
    release_date: new Date('2019-04-05T06:07:08.901Z'),
  }
  const NOTES_DATES = {
    create_date: new Date('1970-01-01T00:00:00.001Z'),
    update_date: new Date('1970-01-01T00:00:00.002Z'),
    release_date: null,
  }
  const ROOT_DATES = {
    create_date: new Date('2018-01-02T03:04:05.678Z'),
    update_date: new Date('2021-02-03T04:05:06.789Z'),
    release_date: new Date('2020-05-06T07:08:09.123Z'),
  }

  function target_dates(dates: {
    create_date: Date
    update_date: Date
    release_date: Date | null
  }) {
    return {
      create_date: dates.create_date.toISOString(),
      update_date: dates.update_date.toISOString(),
      release_date: dates.release_date === null ? null : dates.release_date.toISOString(),
    }
  }

  const rows = [
    item(1, [2, 3] as unknown as Item['original'], {
      title: 'root', tags: [10], attributes: { page_direction: 'rtl', book_texture: { mode: 'x' } }, ...ROOT_DATES,
    }),
    item(2, [4] as unknown as Item['original'], { title: 'chapter', tags: [10], ...CHAPTER_DATES }),
    item(3, fileid('3.txt'), {
      title: 'notes', tags: [11], attributes: { book_texture: { mode: 'x' } }, ...NOTES_DATES,
    }),
    item(4, fileid('4.jpg'), { title: 'page', ...PAGE_DATES }),
  ]
  const tags = new Map<number, Tag>([
    [10, { id: tagID(10), name: 'type/manga', attributes: {} }],
    [11, { id: tagID(11), name: 'color/red', attributes: {} }],
  ])
  const files = new Map<string, Blob>([
    ['3.txt', new Blob(['notes'])],
    ['4.jpg', new Blob(['image'])],
  ])

  function make_target(options: {
    cleanup_remove_fail?: boolean
    existing_migrating_tag_id?: number
    initial_items?: Array<{ id: number; tags: number[]; update_date: string }>
    batching?: boolean
    batch_fail_title?: string
    local_file_import?: boolean
    local_file_fail_file_id?: string
  } = {}) {
    const calls: string[] = []
    const payloads: V3AddItemInput[] = []
    const stored = new Map<number, { tags: number[]; update_date: string }>()
    const target_tag_by_name = new Map<string, number>()
    if (options.existing_migrating_tag_id !== undefined) {
      target_tag_by_name.set('sys/migrating', options.existing_migrating_tag_id)
    }
    for (const initial of options.initial_items ?? []) {
      stored.set(initial.id, { tags: [...initial.tags], update_date: initial.update_date })
    }
    let next_item = 900
    let next_tag = 700
    const target: V3MigrationTarget = {
      async verify() { calls.push('verify') },
      async get_or_create_tag(name) {
        calls.push(`tag:${name}`)
        const key = name.toLowerCase()
        let id = target_tag_by_name.get(key)
        if (id === undefined) {
          id = next_tag++
          target_tag_by_name.set(key, id)
        }
        return { id, title: name }
      },
      async upload_blob(_file, filename) {
        calls.push(`upload:${filename}`)
        const is_image = filename.endsWith('.jpg')
        return {
          id: `$blob_${filename}`,
          size: 5,
          mime: is_image ? 'image/jpeg' : 'text/plain',
          width: is_image ? 10 : null,
          height: is_image ? 20 : null,
        }
      },
      async add_item(payload) {
        calls.push(`add:${payload.title}`)
        payloads.push(payload)
        const id = next_item++
        stored.set(id, { tags: [...payload.tags], update_date: payload.update_date })
        return { id }
      },
      ...(options.batching ? {
        async add_items_batching(batch: V3AddItemInput[]): Promise<V3AddItemBatchingResult[]> {
          calls.push(`add-batch:${batch.map(payload => payload.title).join(',')}`)
          return batch.map(payload => {
            if (options.batch_fail_title === payload.title) {
              return { ok: false as const, status: 400, message: `batch failed: ${payload.title}` }
            }
            payloads.push(payload)
            const id = next_item++
            stored.set(id, { tags: [...payload.tags], update_date: payload.update_date })
            return { ok: true as const, id }
          })
        },
      } : {}),
      ...(options.local_file_import ? {
        async fileid2blob(files: V3FileID2BlobInput[]): Promise<V3FileID2BlobResult[]> {
          calls.push(`fileid2blob:${files.map(file => `${file.file_id}@${file.path}`).join(',')}`)
          return files.map(file => {
            if (options.local_file_fail_file_id === file.file_id) {
              return { result: 'failure' as const, cause: `cannot read ${file.file_id}` }
            }
            const is_image = file.file_id.endsWith('.jpg')
            return {
              result: 'done' as const,
              file_id: file.file_id,
              path: file.path,
              blob: {
                id: `$blob_${file.file_id}`,
                size: 5,
                mime: is_image ? 'image/jpeg' : 'text/plain',
                width: is_image ? 10 : null,
                height: is_image ? 20 : null,
              },
            }
          })
        },
      } : {}),
      async get_items(ids) {
        calls.push(`get:${ids.join(',')}`)
        return ids.map(id => {
          const state = stored.get(id)
          if (state === undefined) throw new Error(`missing ${id}`)
          return { id, tags: [...state.tags], update_date: state.update_date }
        })
      },
      async remove_item_tags_without_update_date(id, tag_ids) {
        calls.push(`remove-tags:${id}:${tag_ids.join(',')}`)
        if (options.cleanup_remove_fail) throw new Error('cleanup remove failed')
        const state = stored.get(id)
        if (state === undefined) throw new Error(`missing ${id}`)
        const remove = new Set(tag_ids)
        state.tags = state.tags.filter(tag_id => !remove.has(tag_id))
        // Deliberately keep update_date unchanged.
      },
    }
    return { target, calls, payloads, stored, tag_ids_by_name: target_tag_by_name }
  }

  function make_v2_marker(
    initial: Item[],
    fail?: 'lock' | 'update',
    migrated_tag_id = 77,
    known_tags: readonly Tag[] = [],
  ) {
    const calls: string[] = []
    const stored = new Map(initial.map(row => [Number(row.id), { ...row, tags: [...row.tags] }]))
    const migrated_tag = { id: tagID(migrated_tag_id), name: 'v3_migrated', attributes: {} }
    const tags_by_name = new Map<string, Tag>(
      known_tags.map(tag => [tag.name.toLowerCase(), tag] as const),
    )
    tags_by_name.set(migrated_tag.name.toLowerCase(), migrated_tag)
    let next_tag_id = 1000
    let locked = false
    const marker: V2MigrationMarker = {
      async get_or_create_tag(name) {
        calls.push(`tag:${name}`)
        const existing = tags_by_name.get(name.toLowerCase())
        if (existing !== undefined) return existing
        const created: Tag = {
          id: tagID(next_tag_id++),
          name,
          attributes: {},
        }
        tags_by_name.set(name.toLowerCase(), created)
        return created
      },
      async lock() {
        calls.push('lock')
        if (fail === 'lock' || locked) throw new Error('repository is already locked')
        locked = true
      },
      async get_items(ids) {
        if (!locked) throw new Error('repository is not locked')
        calls.push(`get:${ids.join(',')}`)
        return ids.map(id => {
          const row = stored.get(Number(id))
          if (row === undefined) throw new Error(`missing ${id}`)
          return { ...row, tags: [...row.tags] }
        })
      },
      async update_in_lock(id, next_tags) {
        if (!locked) throw new Error('repository is not locked')
        calls.push(`mark:${Number(id)}:${next_tags.join(',')}`)
        if (fail === 'update') throw new Error('v2 update-in-lock failed')
        const row = stored.get(Number(id))
        if (row === undefined) throw new Error(`missing ${id}`)
        row.tags = [...next_tags]
        // update_date intentionally stays exactly as it was before the tag operation.
      },
      async unlock() {
        calls.push('unlock')
        if (!locked) throw new Error('repository is not locked')
        locked = false
      },
    }
    return {
      marker,
      calls,
      stored,
      tag_ids_by_name: tags_by_name,
      is_locked: () => locked,
    }
  }

  test('verifies first, reuses tag names, uploads leaves, and builds children in original order', async () => {
    const fake = make_target()
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))
    const report = await execute_v3_migration(plan, source_from(rows, files, tags), fake.target)

    expect(fake.calls).toEqual([
      'verify',
      'tag:type/manga',
      'tag:color/red',
      'tag:v3_migrated',
      'tag:sys/migrating',
      'upload:4.jpg',
      'add:page',
      'add:chapter',
      'upload:3.txt',
      'add:notes',
      'add:root',
      'remove-tags:900:703',
      'remove-tags:901:703',
      'remove-tags:902:703',
      'remove-tags:903:703',
      'get:900,901,902,903',
    ])
    expect(fake.calls.filter(call => call.startsWith('upload:'))).toEqual(['upload:4.jpg', 'upload:3.txt'])
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual(['add:page', 'add:chapter', 'add:notes', 'add:root'])
    expect(fake.calls.filter(call => call === 'tag:type/manga')).toHaveLength(1)
    expect(fake.calls.indexOf('tag:sys/migrating')).toBeLessThan(fake.calls.indexOf('add:page'))
    expect(fake.calls.includes('updateItem')).toBe(false)
    expect(fake.calls.some(call => (
      call === 'lock' || call === 'unlock' || call.startsWith('mark:')
    ))).toBe(false)

    expect(fake.payloads).toEqual([
      { role: 'image', blob_id: '$blob_4.jpg', title: 'page', attributes: {}, tags: [702, 703], ...target_dates(PAGE_DATES) },
      {
        role: 'entity', kind: 'manga', title: 'chapter', attributes: {}, tags: [700, 702, 703], children: [900],
        ...target_dates(CHAPTER_DATES),
      },
      { role: 'file', blob_id: '$blob_3.txt', title: 'notes', attributes: {}, tags: [701, 702, 703], ...target_dates(NOTES_DATES) },
      {
        role: 'entity', kind: 'manga', title: 'root', attributes: { page_direction: 'rtl' }, tags: [700, 702, 703], children: [901, 902],
        ...target_dates(ROOT_DATES),
      },
    ])
    expect(fake.payloads.every(payload => !('book_texture' in payload.attributes))).toBe(true)
    expect(fake.payloads.every(payload => 'release_date' in payload)).toBe(true)
    expect(fake.payloads.every(payload => (
      payload.tags.includes(702) && payload.tags.includes(703)
    ))).toBe(true)
    expect([...fake.stored.values()].map(state => state.tags)).toEqual([
      [702], [700, 702], [701, 702], [700, 702],
    ])
    expect([...fake.stored.values()].map(state => state.update_date))
      .toEqual(fake.payloads.map(payload => payload.update_date))
    expect(report).toMatchObject({
      root_count: 1,
      item_count: 4,
      uploaded_count: 2,
      tag_count: 2,
      tagged_count: 4,
      migrated_tag_id: 702,
      created_items: [
        { source_id: 4, target_id: 900, title: 'page' },
        { source_id: 2, target_id: 901, title: 'chapter' },
        { source_id: 3, target_id: 902, title: 'notes' },
        { source_id: 1, target_id: 903, title: 'root' },
      ],
    })
    expect(report.migrating_cleanup_warning).toBeUndefined()
    expect(rows[0].attributes.book_texture).toEqual({ mode: 'x' })
  })

  test('creates file leaves through addItemWithDatesBatching before their parents', async () => {
    const fake = make_target({ batching: true })
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))
    const report = await execute_v3_migration(plan, source_from(rows, files, tags), fake.target)

    expect(fake.calls.filter(call => call.startsWith('upload:'))).toEqual(['upload:4.jpg', 'upload:3.txt'])
    expect(fake.calls.filter(call => call === 'add-batch:page,notes')).toHaveLength(1)
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual(['add:chapter', 'add:root'])
    const batch_index = fake.calls.indexOf('add-batch:page,notes')
    expect(fake.calls.indexOf('upload:3.txt')).toBeLessThan(batch_index)
    expect(batch_index).toBeLessThan(fake.calls.indexOf('add:chapter'))
    expect(fake.payloads).toEqual([
      { role: 'image', blob_id: '$blob_4.jpg', title: 'page', attributes: {}, tags: [702, 703], ...target_dates(PAGE_DATES) },
      { role: 'file', blob_id: '$blob_3.txt', title: 'notes', attributes: {}, tags: [701, 702, 703], ...target_dates(NOTES_DATES) },
      {
        role: 'entity', kind: 'manga', title: 'chapter', attributes: {}, tags: [700, 702, 703], children: [900],
        ...target_dates(CHAPTER_DATES),
      },
      {
        role: 'entity', kind: 'manga', title: 'root', attributes: { page_direction: 'rtl' }, tags: [700, 702, 703], children: [902, 901],
        ...target_dates(ROOT_DATES),
      },
    ])
    expect(report.created_items).toEqual([
      { source_id: 4, target_id: 900, title: 'page' },
      { source_id: 2, target_id: 902, title: 'chapter' },
      { source_id: 3, target_id: 901, title: 'notes' },
      { source_id: 1, target_id: 903, title: 'root' },
    ])
  })

  test('a failed batch item stops parent creation while successful batch items remain recorded', async () => {
    const fake = make_target({ batching: true, batch_fail_title: 'page' })
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))

    await expect(execute_v3_migration(plan, source_from(rows, files, tags), fake.target))
      .rejects.toThrow(/迁移 Item\(id=4, title="page"\) 失败: batch failed: page/)
    expect(fake.calls.filter(call => call === 'add-batch:page,notes')).toHaveLength(1)
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual([])
    expect([...fake.stored.keys()]).toEqual([900])
  })

  test('splits file leaves into bounded addItemWithDatesBatching requests', async () => {
    const count = DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE + 1
    const batch_rows = Array.from({ length: count }, (_, index) => (
      item(index + 1, fileid(`${index + 1}.jpg`), { title: `batch-${index + 1}` })
    ))
    const batch_files = new Map<string, Blob>(
      batch_rows.map(row => [`${row.id}.jpg`, new Blob([`image-${row.id}`])]),
    )
    const source = source_from(batch_rows, batch_files)
    const plan = await build_migration_plan(batch_rows.map(row => row.id), source)
    const fake = make_target({ batching: true })

    await execute_v3_migration(plan, source, fake.target, undefined, { file_concurrency: 4 })

    expect(fake.calls
      .filter(call => call.startsWith('add-batch:'))
      .map(call => call.slice('add-batch:'.length).split(',').length))
      .toEqual([DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE, 1])
  })

  test('accepts every selectable migration batch size', async () => {
    for (const batch_size of V3_MIGRATION_ITEM_BATCH_SIZES) {
      const count = batch_size + 1
      const batch_rows = Array.from({ length: count }, (_, index) => (
        item(index + 1, fileid(`${index + 1}.jpg`), { title: `sized-${batch_size}-${index + 1}` })
      ))
      const batch_files = new Map<string, Blob>(
        batch_rows.map(row => [`${row.id}.jpg`, new Blob([`image-${row.id}`])]),
      )
      const source = source_from(batch_rows, batch_files)
      const plan = await build_migration_plan(batch_rows.map(row => row.id), source)
      const fake = make_target({ batching: true })

      await execute_v3_migration(plan, source, fake.target, undefined, {
        file_concurrency: 4,
        item_batch_size: batch_size,
      })

      expect(fake.calls
        .filter(call => call.startsWith('add-batch:'))
        .map(call => call.slice('add-batch:'.length).split(',').length))
        .toEqual([batch_size, 1])
    }
  })

  test('imports file leaves through fileid2path and FileID2Blob without browser uploads', async () => {
    const fake = make_target({ batching: true, local_file_import: true })
    const source = source_from(rows, files, tags)
    const plan = await build_migration_plan([itemID(1)], source)
    const report = await execute_v3_migration(plan, source, fake.target)

    expect(fake.calls.filter(call => call.startsWith('upload:'))).toEqual([])
    expect(fake.calls.filter(call => call.startsWith('fileid2blob:'))).toEqual([
      'fileid2blob:4.jpg@/v2-files/4.jpg,3.txt@/v2-files/3.txt',
    ])
    expect(fake.calls.filter(call => call === 'add-batch:page,notes')).toHaveLength(1)
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual(['add:chapter', 'add:root'])
    expect(report.created_items.map(item => item.title)).toEqual(['page', 'chapter', 'notes', 'root'])
    expect(report.uploaded_count).toBe(2)
  })

  test('a fileid2path failure stops before importing any Blob or creating any Item', async () => {
    const fake = make_target({ batching: true, local_file_import: true })
    const source = source_from(rows, files, tags)
    source.fileid2path = async file_ids => file_ids.map((file_id, index) => (
      index === 1
        ? { result: 'failure' as const, cause: `missing source ${String(file_id)}` }
        : { result: 'done' as const, file_id: file_id as FileID, path: `/v2-files/${String(file_id)}` }
    ))
    const plan = await build_migration_plan([itemID(1)], source)

    await expect(execute_v3_migration(plan, source, fake.target))
      .rejects.toThrow(/fileid2path 失败: missing source 3\.txt/)
    expect(fake.calls.filter(call => call.startsWith('fileid2blob:'))).toEqual([])
    expect(fake.calls.filter(call => call === 'add-batch:page,notes')).toEqual([])
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual([])
  })

  test('a FileID2Blob failure stops before creating Items for that batch', async () => {
    const fake = make_target({
      batching: true,
      local_file_import: true,
      local_file_fail_file_id: '3.txt',
    })
    const source = source_from(rows, files, tags)
    const plan = await build_migration_plan([itemID(1)], source)

    await expect(execute_v3_migration(plan, source, fake.target))
      .rejects.toThrow(/FileID2Blob 失败: cannot read 3\.txt/)
    expect(fake.calls.filter(call => call.startsWith('fileid2blob:'))).toHaveLength(1)
    expect(fake.calls.filter(call => call === 'add-batch:page,notes')).toEqual([])
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual([])
  })

  test('overlaps multiple fileid2path to FileID2Blob batch pipelines', async () => {
    const count = 16
    const batch_rows = Array.from({ length: count }, (_, index) => (
      item(index + 1, fileid(`${index + 1}.jpg`), { title: `parallel-${index + 1}` })
    ))
    const batch_files = new Map<string, Blob>(
      batch_rows.map(row => [`${row.id}.jpg`, new Blob([`image-${row.id}`])]),
    )
    const source = source_from(batch_rows, batch_files)
    const fake = make_target({ batching: true, local_file_import: true })
    let active = 0
    let max_active = 0
    let mark_two_active!: () => void
    const two_active = new Promise<void>(resolve => {
      mark_two_active = resolve
    })
    let release!: () => void
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const original_import = fake.target.fileid2blob!
    fake.target.fileid2blob = async files => {
      active += 1
      max_active = Math.max(max_active, active)
      if (active === 2) mark_two_active()
      await gate
      try {
        return await original_import(files)
      } finally {
        active -= 1
      }
    }

    const plan = await build_migration_plan(batch_rows.map(row => row.id), source)
    const migration = execute_v3_migration(plan, source, fake.target, undefined, {
      file_concurrency: 2,
      item_batch_size: 8,
    })
    let wait_error: unknown
    try {
      await wait_with_timeout(two_active, '并行 fileid2path → FileID2Blob 流水线')
      expect(max_active).toBe(2)
    } catch (error) {
      wait_error = error
    } finally {
      release()
    }
    const report = await migration
    if (wait_error !== undefined) throw wait_error
    expect(report.created_items).toHaveLength(count)
    expect(fake.calls.filter(call => call.startsWith('fileid2blob:'))).toHaveLength(2)
    expect(fake.calls.filter(call => call.startsWith('add-batch:'))).toHaveLength(2)
  })

  test('a parallel batch failure stops dispatching additional pipelines', async () => {
    const count = 24
    const batch_rows = Array.from({ length: count }, (_, index) => (
      item(index + 1, fileid(`${index + 1}.jpg`), { title: `stop-parallel-${index + 1}` })
    ))
    const batch_files = new Map<string, Blob>(
      batch_rows.map(row => [`${row.id}.jpg`, new Blob([`image-${row.id}`])]),
    )
    const source = source_from(batch_rows, batch_files)
    const original_lookup = source.fileid2path!
    source.fileid2path = async file_ids => {
      const results = await original_lookup(file_ids)
      if (file_ids.some(file_id => String(file_id) === '1.jpg')) {
        return [
          { result: 'failure' as const, cause: 'path 1.jpg is unavailable' },
          ...results.slice(1),
        ]
      }
      return results
    }
    const fake = make_target({ batching: true, local_file_import: true })
    const plan = await build_migration_plan(batch_rows.map(row => row.id), source)

    await expect(execute_v3_migration(plan, source, fake.target, undefined, {
      file_concurrency: 2,
      item_batch_size: 8,
    })).rejects.toThrow(/fileid2path 失败: path 1\.jpg is unavailable/)
    expect(fake.calls.filter(call => call.startsWith('fileid2blob:'))).toEqual([])
    expect(fake.calls.filter(call => call.startsWith('add-batch:'))).toEqual([])
    expect(fake.calls.filter(call => call.startsWith('add:'))).toEqual([])
  })

  test('reuses an existing sys/migrating tag instead of creating another one', async () => {
    const fake = make_target({ existing_migrating_tag_id: 650 })
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))

    const report = await execute_v3_migration(plan, source_from(rows, files, tags), fake.target)

    expect(fake.calls.filter(call => call === 'tag:sys/migrating')).toHaveLength(1)
    expect(fake.payloads.every(payload => payload.tags.includes(650))).toBe(true)
    expect(fake.payloads.every(payload => payload.tags.includes(702))).toBe(true)
    expect(fake.payloads.every(payload => !payload.tags.includes(703))).toBe(true)
    expect([...fake.stored.values()].every(row => !row.tags.includes(650))).toBe(true)
    expect(report.migrating_cleanup_warning).toBeUndefined()
  })

  test('removes sys/migrating only from target Items created in this run', async () => {
    const existing_update_date = '2020-01-01T00:00:00.000Z'
    const fake = make_target({
      existing_migrating_tag_id: 650,
      initial_items: [{ id: 850, tags: [650, 42], update_date: existing_update_date }],
    })
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))

    const report = await execute_v3_migration(plan, source_from(rows, files, tags), fake.target)

    expect(fake.stored.get(850)).toEqual({ tags: [650, 42], update_date: existing_update_date })
    expect(fake.calls.some(call => (
      call.startsWith('get:850') || call.startsWith('remove-tags:850')
    ))).toBe(false)
    expect(report.created_items.every(row => row.target_id !== 850)).toBe(true)
    expect(fake.payloads.every(payload => payload.tags.includes(650))).toBe(true)
    expect([...fake.stored.entries()]
      .filter(([id]) => id !== 850)
      .every(([, state]) => !state.tags.includes(650))).toBe(true)
  })

  test('a source tag already named v3_migrated is reused without adding it twice', async () => {
    const source_tags = new Map<number, Tag>([
      ...tags,
      [12, { id: tagID(12), name: 'v3_migrated', attributes: {} }],
    ])
    const source_rows = [
      item(1, [2] as unknown as Item['original'], { title: 'root', tags: [12] }),
      item(2, fileid('4.jpg'), { title: 'page', tags: [10] }),
    ]
    const fake = make_target()
    const plan = await build_migration_plan([itemID(1)], source_from(source_rows, files, source_tags))
    const report = await execute_v3_migration(plan, source_from(source_rows, files, source_tags), fake.target)
    expect(report.migrated_tag_id).toBe(701)
    expect(fake.calls.filter(call => call.startsWith('tag:v3_migrated'))).toHaveLength(1)
    expect(fake.calls.filter(call => call.startsWith('tag:sys/migrating'))).toHaveLength(1)
    expect(report.tagged_count).toBe(2)
    expect(fake.calls.filter(call => call.startsWith('remove-tags:'))).toEqual([
      'remove-tags:900:702',
      'remove-tags:901:702',
    ])
    expect(fake.payloads.map(payload => payload.tags)).toEqual([
      [700, 701, 702],
      [701, 702],
    ])
    expect([...fake.stored.values()].map(state => state.tags)).toEqual([[700, 701], [701]])
  })

  test('rejects a v2 source tag reserved as sys/migrating before writing target Items', async () => {
    for (const reserved_name of ['sys/migrating', 'SYS/Migrating']) {
      const reserved_rows = [item(1, fileid('4.jpg'), { title: 'page', tags: [12] })]
      const reserved_tags = new Map<number, Tag>([
        [12, { id: tagID(12), name: reserved_name, attributes: {} }],
      ])
      const read_source = source_from(reserved_rows, files, reserved_tags)
      const plan = await build_migration_plan([itemID(1)], read_source)
      const fake = make_target()

      await expect(execute_v3_migration(plan, read_source, fake.target))
        .rejects.toThrow(/迁移保留标签.*sys\/migrating/)
      expect(fake.calls).toEqual(['verify'])
      expect(fake.payloads).toEqual([])
    }
  })

  test('fails before uploading or creating Items when sys/migrating cannot be obtained', async () => {
    const fake = make_target()
    const target: V3MigrationTarget = {
      ...fake.target,
      async get_or_create_tag(name) {
        if (name === 'sys/migrating') throw new Error('tag create failed')
        return fake.target.get_or_create_tag(name)
      },
    }
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))

    await expect(execute_v3_migration(plan, source_from(rows, files, tags), target))
      .rejects.toThrow(/无法在 v3 创建或获取迁移标记标签 sys\/migrating.*tag create failed/)
    expect(fake.payloads).toEqual([])
    expect(fake.calls.some(call => (
      call.startsWith('upload:') || call.startsWith('add:') || call.startsWith('remove-tags:')
    ))).toBe(false)
  })

  test('a failed handshake makes no tag, blob or item write calls', async () => {
    const calls: string[] = []
    const target: V3MigrationTarget = {
      async verify() { calls.push('verify'); throw new Error('not v3') },
      async get_or_create_tag(name) { calls.push(`tag:${name}`); return { id: 1, title: name } },
      async upload_blob() { calls.push('upload'); throw new Error('unexpected') },
      async add_item() { calls.push('add'); return { id: 1 } },
      async get_items() { calls.push('get'); return [] },
      async remove_item_tags_without_update_date() { calls.push('remove-tags') },
    }
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))
    await expect(execute_v3_migration(plan, source_from(rows, files, tags), target)).rejects.toThrow(/not v3/)
    expect(calls).toEqual(['verify'])
  })

  test('marks the original v2 Items after v3 success and preserves both update_dates', async () => {
    const fake = make_target()
    const v2fake = make_v2_marker(rows)
    const read_source = source_from(rows, files, tags)
    const source = { ...read_source, ...v2fake.marker }
    const plan = await build_migration_plan([itemID(1)], source)
    const before = new Map([...v2fake.stored].map(([id, row]) => [id, row.update_date.getTime()]))
    const source_calls_before_cleanup: string[][] = []
    let cleanup_started = false
    const target: V3MigrationTarget = {
      ...fake.target,
      async remove_item_tags_without_update_date(id, tag_ids) {
        if (!cleanup_started) {
          cleanup_started = true
          source_calls_before_cleanup.push([...v2fake.calls])
        }
        return fake.target.remove_item_tags_without_update_date(id, tag_ids)
      },
    }
    const cleanup_progress: string[] = []

    const report = await execute_v2_to_v3_migration(plan, source, target, progress => {
      if (progress.phase === 'cleanup') {
        cleanup_progress.push(`${progress.done}/${progress.total}`)
      }
    })

    expect(report).toMatchObject({ item_count: 4, tagged_count: 4, source_tagged_count: 4 })
    expect(report.migrating_cleanup_warning).toBeUndefined()
    expect([...v2fake.stored.values()].every(row => row.tags.includes(77))).toBe(true)
    expect([...v2fake.stored.values()].map(row => row.tags)).toEqual([
      [10, 77], [10, 77], [11, 77], [77],
    ])
    expect([...v2fake.stored.values()].every(row => !row.tags.includes(703))).toBe(true)
    expect([...v2fake.stored].every(([id, row]) => row.update_date.getTime() === before.get(id))).toBe(true)
    expect(v2fake.calls).toEqual([
      'tag:v3_migrated',
      'lock',
      'get:4,2,3,1',
      'mark:4:77',
      'mark:2:10,77',
      'mark:3:11,77',
      'mark:1:10,77',
      'get:4,2,3,1',
      'unlock',
    ])
    // The target-side cleanup must start only after v2 marking has verified and unlocked.
    expect(source_calls_before_cleanup).toEqual([v2fake.calls])
    expect(v2fake.is_locked()).toBe(false)
    expect(fake.calls.some(call => (
      call === 'lock' || call === 'unlock' || call.startsWith('mark:')
    ))).toBe(false)
    expect([...fake.stored.values()].every(row => row.tags.includes(702))).toBe(true)
    expect([...fake.stored.values()].some(row => row.tags.includes(703))).toBe(false)
    expect([...fake.stored.values()].map(row => row.tags)).toEqual([
      [702], [700, 702], [701, 702], [700, 702],
    ])
    expect(cleanup_progress).toEqual(['1/4', '2/4', '3/4', '4/4'])
  })

  test('a cleanup failure still reports completion and leaves target markers for manual cleanup', async () => {
    const fake = make_target({ cleanup_remove_fail: true })
    const v2fake = make_v2_marker(rows)
    const source = { ...source_from(rows, files, tags), ...v2fake.marker }
    const plan = await build_migration_plan([itemID(1)], source)

    const report = await execute_v2_to_v3_migration(plan, source, fake.target)

    expect(report).toMatchObject({
      item_count: 4,
      tagged_count: 4,
      source_tagged_count: 4,
      migrating_cleanup_warning: expect.stringMatching(/sys\/migrating.*请勿重复迁移/s),
    })
    expect(report.migrating_cleanup_warning).toMatch(/迁移已完成.*cleanup remove failed/)
    expect([...v2fake.stored.values()].every(row => row.tags.includes(77))).toBe(true)
    expect([...v2fake.stored.values()].every(row => !row.tags.includes(703))).toBe(true)
    expect([...fake.stored.values()].every(row => row.tags.includes(702))).toBe(true)
    expect([...fake.stored.values()].every(row => row.tags.includes(703))).toBe(true)
  })

  test('a cleanup verification failure still returns a warning with target markers intact', async () => {
    const fake = make_target()
    const target: V3MigrationTarget = {
      ...fake.target,
      // Claim success without changing the stored Item, so the final read must
      // catch the still-present temporary marker.
      async remove_item_tags_without_update_date() {},
    }
    const plan = await build_migration_plan([itemID(1)], source_from(rows, files, tags))

    const report = await execute_v3_migration(plan, source_from(rows, files, tags), target)

    expect(report.migrating_cleanup_warning)
      .toMatch(/迁移已完成.*移除 sys\/migrating 标签后校验失败/)
    expect(report.migrating_cleanup_warning).toMatch(/请勿重复迁移.*sys\/migrating/)
    expect([...fake.stored.values()].every(row => row.tags.includes(703))).toBe(true)
  })

  test('keeps target markers when v2 marking fails after the v3 side succeeded', async () => {
    const fake = make_target()
    const v2fake = make_v2_marker(rows, 'update')
    const source = { ...source_from(rows, files, tags), ...v2fake.marker }
    const plan = await build_migration_plan([itemID(1)], source)

    await expect(execute_v2_to_v3_migration(plan, source, fake.target))
      .rejects.toThrow(/v2 原 Item 添加 v3_migrated 标签失败.*sys\/migrating/s)

    expect(fake.calls.some(call => call.startsWith('remove-tags:'))).toBe(false)
    expect(v2fake.is_locked()).toBe(false)
    expect([...fake.stored.values()].every(row => row.tags.includes(702))).toBe(true)
    expect([...fake.stored.values()].every(row => row.tags.includes(703))).toBe(true)
    expect([...v2fake.stored.values()].every(row => !row.tags.includes(77))).toBe(true)
  })

  test('v2 source marking: lock failure writes no tags; update failure still unlocks', async () => {
    const lock_fail = make_v2_marker(rows, 'lock')
    const ids = rows.map(row => row.id)
    await expect(mark_v2_items_migrated(ids, lock_fail.marker)).rejects.toThrow(/无法锁定 v2 repository/)
    expect(lock_fail.calls.some(call => call.startsWith('mark:'))).toBe(false)
    expect(lock_fail.calls.includes('unlock')).toBe(false)

    const update_fail = make_v2_marker(rows, 'update')
    await expect(mark_v2_items_migrated(ids, update_fail.marker)).rejects.toThrow(/v2 原 Item 添加 v3_migrated 标签失败/)
    expect(update_fail.calls.at(-1)).toBe('unlock')
    expect(update_fail.is_locked()).toBe(false)
  })

  test('v2 source tag already named v3_migrated is reused without duplicate tags', async () => {
    const source_rows = [
      item(1, null, { title: 'saved query', tags: [12], attributes: { listing: '{}' } }),
      item(2, fileid('4.jpg'), { title: 'page', tags: [] }),
    ]
    const source_tags = new Map<number, Tag>([
      [12, { id: tagID(12), name: 'v3_migrated', attributes: {} }],
    ])
    const marker = make_v2_marker(source_rows, undefined, 12)
    const count = await mark_v2_items_migrated(source_rows.map(row => row.id), marker.marker)
    expect(count).toBe(2)
    expect([...marker.stored.values()].map(row => row.tags)).toEqual([[12], [12]])
    // The existing tag object is the migrated tag; only the untagged page needs updateInLock.
    expect(marker.calls.filter(call => call.startsWith('mark:'))).toEqual(['mark:2:12'])
    expect(marker.calls.filter(call => call === 'tag:v3_migrated')).toHaveLength(1)
  })

  const concurrent_rows = [
    item(1, [2, 3, 4] as unknown as Item['original'], { title: 'root' }),
    item(2, fileid('2.txt'), { title: 'leaf-a' }),
    item(3, fileid('3.txt'), { title: 'leaf-b' }),
    item(4, fileid('4.jpg'), { title: 'leaf-c' }),
  ]
  const concurrent_files = new Map<string, Blob>([
    ...files,
    ['2.txt', new Blob(['two'])],
  ])

  test('file concurrency overlaps only file leaves, then creates non-leaves in plan order', async () => {
    const read_source = source_from(concurrent_rows, concurrent_files)
    const v2fake = make_v2_marker(concurrent_rows)
    const source = { ...read_source, ...v2fake.marker }
    const plan = await build_migration_plan([itemID(1)], source)
    const fake = make_target()

    let active_leaves = 0
    let max_active_leaves = 0
    let started_leaves = 0
    let completed_leaves = 0
    let release_first_two!: () => void
    const first_two_started = new Promise<void>(resolve => { release_first_two = resolve })
    const add_started: string[] = []
    const non_leaf_started_early: string[] = []
    const target: V3MigrationTarget = {
      ...fake.target,
      async add_item(payload) {
        add_started.push(payload.title)
        if (payload.role === 'image' || payload.role === 'file') {
          active_leaves += 1
          max_active_leaves = Math.max(max_active_leaves, active_leaves)
          started_leaves += 1
          if (started_leaves === 2) release_first_two()
          try {
            await wait_with_timeout(first_two_started, '前两个文件叶子并发')
            await delay(10)
            return await fake.target.add_item(payload)
          } finally {
            active_leaves -= 1
            completed_leaves += 1
          }
        }
        if (completed_leaves !== 3) non_leaf_started_early.push(payload.title)
        return fake.target.add_item(payload)
      },
    }

    const item_progress: number[] = []
    const report = await execute_v2_to_v3_migration(
      plan,
      source,
      target,
      progress => {
        if (progress.phase === 'items') item_progress.push(progress.done)
      },
      { file_concurrency: 2 },
    )

    expect(max_active_leaves).toBe(2)
    expect(started_leaves).toBe(3)
    expect(completed_leaves).toBe(3)
    expect(non_leaf_started_early).toEqual([])
    expect(add_started).toHaveLength(4)
    expect([...add_started.slice(0, 2)].sort()).toEqual(['leaf-a', 'leaf-b'])
    expect(add_started.at(-1)).toBe('root')
    expect(item_progress).toEqual([1, 2, 3, 4])
    expect(report.created_items.map(item => item.title)).toEqual(['leaf-a', 'leaf-b', 'leaf-c', 'root'])
    expect(report.item_count).toBe(4)
    expect(report.uploaded_count).toBe(3)

    const target_id_by_source = new Map(report.created_items.map(row => [row.source_id, row.target_id]))
    const root_payload = fake.payloads.find(payload => payload.title === 'root')
    expect(root_payload?.role).toBe('entity')
    if (root_payload?.role !== 'entity') throw new Error('root payload missing')
    expect(root_payload.children).toEqual([2, 3, 4].map(source_id => target_id_by_source.get(source_id)))
  })

  test('stops dispatching file leaves after an error and waits for in-flight leaves', async () => {
    const source = source_from(concurrent_rows, concurrent_files)
    const plan = await build_migration_plan([itemID(1)], source)
    const fake = make_target()
    let signal_slow_started!: () => void
    const slow_started = new Promise<void>(resolve => { signal_slow_started = resolve })
    const add_started: string[] = []
    let slow_finished = false
    const target: V3MigrationTarget = {
      ...fake.target,
      async add_item(payload) {
        add_started.push(payload.title)
        if (payload.title === 'leaf-a') {
          await wait_with_timeout(slow_started, '第二个文件叶子启动')
          throw new Error('leaf-a failed')
        }
        if (payload.title === 'leaf-b') {
          signal_slow_started()
          await delay(30)
          try {
            return await fake.target.add_item(payload)
          } finally {
            slow_finished = true
          }
        }
        return fake.target.add_item(payload)
      },
    }

    await expect(execute_v3_migration(plan, source, target, undefined, { file_concurrency: 2 }))
      .rejects.toThrow(/leaf-a failed.*sys\/migrating/s)
    expect([...add_started].sort()).toEqual(['leaf-a', 'leaf-b'])
    expect(add_started).not.toContain('leaf-c')
    expect(add_started).not.toContain('root')
    expect(slow_finished).toBe(true)
    expect(fake.payloads.map(payload => payload.title)).toEqual(['leaf-b'])
    expect(fake.calls.some(call => (
      call === 'lock' || call === 'unlock' || call.startsWith('mark:')
    ))).toBe(false)
    expect([...fake.stored.values()]).toHaveLength(1)
    expect([...fake.stored.values()].every(row => (
      row.tags.includes(700) && row.tags.includes(701)
    ))).toBe(true)
    expect(fake.payloads[0]?.tags).toEqual([700, 701])
  })

  test('rejects invalid file concurrency before verifying or writing', async () => {
    const fake = make_target()
    const source = source_from(rows, files, tags)
    const plan = await build_migration_plan([itemID(1)], source)
    for (const file_concurrency of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(execute_v3_migration(plan, source, fake.target, undefined, { file_concurrency }))
        .rejects.toThrow(/并发数必须是正整数/)
    }
    expect(fake.calls).toEqual([])
  })

  test('rejects batch sizes outside the selectable set before verifying or writing', async () => {
    const fake = make_target()
    const source = source_from(rows, files, tags)
    const plan = await build_migration_plan([itemID(1)], source)
    for (const item_batch_size of [0, 7, 9, 20, 48, 65, 1.5, Number.NaN]) {
      await expect(execute_v3_migration(plan, source, fake.target, undefined, { item_batch_size }))
        .rejects.toThrow(/文件批次大小必须是 8、16、24、32、64 之一/)
    }
    expect(fake.calls).toEqual([])
  })

  test('normalizes extra migration tag names and rejects reserved names', () => {
    expect(normalize_extra_migration_tags([
      ' 批次/一 ',
      'Batch',
      ' batch ',
      '批次/二',
    ])).toEqual(['批次/一', 'Batch', '批次/二'])
    expect(normalize_extra_migration_tags([])).toEqual([])
    for (const name of ['', '   ', 'v3_migrated', 'V3_MIGRATED', 'sys/migrating', 'SYS/other']) {
      expect(() => normalize_extra_migration_tags([name])).toThrow()
    }
    expect(() => normalize_extra_migration_tags([1 as unknown as string]))
      .toThrow(/必须是字符串/)
  })

  test('rejects invalid extra tags before verifying or writing', async () => {
    const fake = make_target()
    const source = source_from(rows, files, tags)
    const plan = await build_migration_plan([itemID(1)], source)
    for (const extra_tag_names of [[''], ['v3_migrated'], ['sys/migrating'], ['SYS/batch']]) {
      await expect(execute_v3_migration(plan, source, fake.target, undefined, {
        extra_tag_names,
      })).rejects.toThrow(/额外迁移标签/)
    }
    expect(fake.calls).toEqual([])
  })

  test('adds extra tags to new v3 Items at creation and keeps them through cleanup', async () => {
    const fake = make_target()
    const source = source_from(rows, files, tags)
    const plan = await build_migration_plan([itemID(1)], source)
    const report = await execute_v3_migration(plan, source, fake.target, undefined, {
      extra_tag_names: [' 批次/一 ', '批次/二', '批次/一'],
    })
    const first_extra = fake.tag_ids_by_name.get('批次/一')
    const second_extra = fake.tag_ids_by_name.get('批次/二')
    if (first_extra === undefined || second_extra === undefined) {
      throw new Error('extra tags were not prepared')
    }
    const migrating_tag = fake.tag_ids_by_name.get('sys/migrating')
    expect(report.extra_tag_names).toEqual(['批次/一', '批次/二'])
    expect(report.tag_count).toBe(2)
    expect(fake.calls.filter(call => call === 'tag:批次/一')).toHaveLength(1)
    expect(fake.payloads).toHaveLength(4)
    for (const payload of fake.payloads) {
      expect(payload.tags).toEqual(expect.arrayContaining([first_extra, second_extra]))
      expect(new Set(payload.tags).size).toBe(payload.tags.length)
    }
    expect(fake.calls.filter(call => call.startsWith('remove-tags:')).every(call => (
      migrating_tag !== undefined && call.endsWith(`:${migrating_tag}`)
    ))).toBe(true)
    expect([...fake.stored.values()].every(row => (
      row.tags.includes(first_extra)
      && row.tags.includes(second_extra)
      && (migrating_tag === undefined || !row.tags.includes(migrating_tag))
    ))).toBe(true)
  })

  test('adds every extra tag to v2 and v3 Items and writes the source once per Item', async () => {
    const fake = make_target()
    const v2fake = make_v2_marker(rows)
    const source = { ...source_from(rows, files, tags), ...v2fake.marker }
    const plan = await build_migration_plan([itemID(1)], source)
    const before = new Map(
      [...v2fake.stored].map(([id, row]) => [id, row.update_date.getTime()]),
    )

    const report = await execute_v2_to_v3_migration(plan, source, fake.target, undefined, {
      extra_tag_names: ['批次/一', '批次/二'],
    })

    const target_first = fake.tag_ids_by_name.get('批次/一')
    const target_second = fake.tag_ids_by_name.get('批次/二')
    const target_migrating = fake.tag_ids_by_name.get('sys/migrating')
    const source_first = v2fake.tag_ids_by_name.get('批次/一')?.id
    const source_second = v2fake.tag_ids_by_name.get('批次/二')?.id
    if (
      target_first === undefined || target_second === undefined
      || target_migrating === undefined
      || source_first === undefined || source_second === undefined
    ) {
      throw new Error('extra tags were not prepared')
    }

    expect(report).toMatchObject({
      item_count: 4,
      tagged_count: 4,
      source_tagged_count: 4,
      extra_tag_names: ['批次/一', '批次/二'],
    })
    expect(v2fake.calls.filter(call => call.startsWith('mark:'))).toEqual([
      'mark:4:77,1000,1001',
      'mark:2:10,77,1000,1001',
      'mark:3:11,77,1000,1001',
      'mark:1:10,77,1000,1001',
    ])
    expect(v2fake.calls.filter(call => call === 'lock')).toHaveLength(1)
    expect(v2fake.calls.filter(call => call === 'unlock')).toHaveLength(1)
    expect([...v2fake.stored.values()].every(row => (
      row.tags.includes(77)
      && row.tags.includes(source_first)
      && row.tags.includes(source_second)
    ))).toBe(true)
    expect(v2fake.calls).not.toContain('tag:sys/migrating')
    expect([...v2fake.stored].every(([id, row]) => (
      row.update_date.getTime() === before.get(id)
    ))).toBe(true)
    expect([...fake.stored.values()].every(row => (
      row.tags.includes(target_first)
      && row.tags.includes(target_second)
      && !row.tags.includes(target_migrating)
    ))).toBe(true)
    expect(fake.calls.filter(call => call.startsWith('remove-tags:')).every(call => (
      call.endsWith(`:${target_migrating}`)
    ))).toBe(true)
  })

  test('reuses an extra tag that is already copied and avoids duplicate tag links', async () => {
    const fake = make_target()
    const v2fake = make_v2_marker(rows, undefined, 77, [...tags.values()])
    const source = { ...source_from(rows, files, tags), ...v2fake.marker }
    const plan = await build_migration_plan([itemID(1)], source)

    const report = await execute_v2_to_v3_migration(plan, source, fake.target, undefined, {
      extra_tag_names: ['type/manga'],
    })

    expect(report.extra_tag_names).toEqual(['type/manga'])
    expect(fake.tag_ids_by_name.get('type/manga')).toBe(700)
    expect(fake.calls.filter(call => call === 'tag:type/manga')).toHaveLength(2)
    expect(fake.payloads.every(payload => (
      new Set(payload.tags).size === payload.tags.length
      && payload.tags.includes(700)
    ))).toBe(true)
    expect([...v2fake.stored.values()].every(row => (
      new Set(row.tags).size === row.tags.length
      && row.tags.includes(10)
      && row.tags.includes(77)
    ))).toBe(true)
    expect(v2fake.calls.filter(call => call.startsWith('mark:'))).toHaveLength(4)
  })

  test('creates a type/author Item as entity kind author with its rank, tags and dates', async () => {
    const author_tags = new Map<number, Tag>([
      [20, { id: tagID(20), name: 'type/author', attributes: {} }],
      [21, { id: tagID(21), name: 'author/remu', attributes: {} }],
    ])
    const author = item(1812052, null, {
      title: 'remu',
      tags: [20, 21],
      attributes: { rank: '⭐⭐' },
      create_date: new Date('2020-01-02T03:04:05.006Z'),
      update_date: new Date('2025-02-03T04:05:06.007Z'),
      release_date: new Date('2024-06-07T08:09:10.111Z'),
    })
    const source = source_from([author], new Map(), author_tags)
    const plan = await build_migration_plan([itemID(1812052)], source)
    const fake = make_target()

    const report = await execute_v3_migration(plan, source, fake.target)

    expect(fake.payloads).toEqual([{
      role: 'entity',
      kind: 'author',
      title: 'remu',
      attributes: { rank: '⭐⭐' },
      tags: [700, 701, 702, 703],
      create_date: '2020-01-02T03:04:05.006Z',
      update_date: '2025-02-03T04:05:06.007Z',
      release_date: '2024-06-07T08:09:10.111Z',
    }])
    expect(report.created_items).toEqual([{ source_id: 1812052, target_id: 900, title: 'remu' }])
    expect([...fake.stored.values()].map(state => state.tags)).toEqual([[700, 701, 702]])
  })

  test('naturally sorts direct children for media/gallery Items while keeping every child', async () => {
    const gallery_tag_id = 30
    const gallery_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'Media/Gallery', attributes: {} }],
    ])
    const source_titles = [
      '10.jpg', '2.jpg', '.hidden10.jpg', '1.jpg',
      'b.jpg', '.hidden2.jpg', 'B.jpg', 'a.jpg',
    ]
    const child_ids = source_titles.map((_, index) => 100 + index)
    const source_rows = [
      item(10, child_ids as unknown as Item['original'], { title: 'gallery', tags: [gallery_tag_id] }),
      ...source_titles.map((title, index) => item(child_ids[index]!, fileid(title), { title })),
    ]
    const gallery_files = new Map<string, Blob>(
      source_titles.map(title => [title, new Blob([title])]),
    )
    const source = source_from(source_rows, gallery_files, gallery_tags)
    const parent = source_rows[0]!
    const plan = await build_migration_plan([parent.id], source)
    const fake = make_target()

    const report = await execute_v3_migration(plan, source, fake.target)

    const expected_titles = [
      '.hidden2.jpg', '.hidden10.jpg', '1.jpg', '2.jpg',
      '10.jpg', 'a.jpg', 'b.jpg', 'B.jpg',
    ]
    const sorted_source_ids = expected_titles.map(title => child_ids[source_titles.indexOf(title)]!)
    const target_id_by_source = new Map(report.created_items.map(row => [row.source_id, row.target_id]))
    const parent_payload = fake.payloads.find(payload => payload.title === 'gallery')
    expect(parent_payload).toMatchObject({
      role: 'entity',
      kind: 'gallery',
      children: sorted_source_ids.map(source_id => target_id_by_source.get(source_id)),
    })
    if (parent_payload === undefined || !('children' in parent_payload)) {
      throw new Error('gallery payload missing children')
    }
    expect(parent_payload.children).toHaveLength(source_titles.length)
    expect(parent.original).toEqual(child_ids)
    expect(report.created_items.map(row => row.title)).toEqual([...source_titles, 'gallery'])
  })

  test('keeps original child order for galleries that also have source/hitomi', async () => {
    const gallery_tag_id = 30
    const hitomi_tag_id = 31
    const source_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'media/gallery', attributes: {} }],
      [hitomi_tag_id, { id: tagID(hitomi_tag_id), name: 'Source/Hitomi', attributes: {} }],
    ])
    const source_rows = [
      item(10, [100, 102, 101] as unknown as Item['original'], {
        title: 'hitomi-gallery',
        tags: [gallery_tag_id, hitomi_tag_id],
      }),
      item(100, fileid('10.jpg'), { title: '10.jpg' }),
      item(101, fileid('2.jpg'), { title: '2.jpg' }),
      item(102, fileid('1.jpg'), { title: '1.jpg' }),
    ]
    const source_files = new Map<string, Blob>([
      ['10.jpg', new Blob(['10'])],
      ['2.jpg', new Blob(['2'])],
      ['1.jpg', new Blob(['1'])],
    ])
    const source = source_from(source_rows, source_files, source_tags)
    const parent = source_rows[0]!
    const plan = await build_migration_plan([parent.id], source)
    const fake = make_target()

    const report = await execute_v3_migration(plan, source, fake.target)

    const target_id_by_source = new Map(report.created_items.map(row => [row.source_id, row.target_id]))
    const parent_payload = fake.payloads.find(payload => payload.title === 'hitomi-gallery')
    expect(parent_payload).toMatchObject({
      role: 'entity',
      kind: 'gallery',
      children: [100, 102, 101].map(source_id => target_id_by_source.get(source_id)),
    })
    expect(parent.original).toEqual([100, 102, 101])
  })

  test('sorts each matching nested gallery independently', async () => {
    const gallery_tag_id = 30
    const gallery_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'media/gallery', attributes: {} }],
    ])
    const page_files = new Map<string, Blob>([
      ['p20.jpg', new Blob(['p20'])],
      ['p21.jpg', new Blob(['p21'])],
      ['p22.jpg', new Blob(['p22'])],
      ['p23.jpg', new Blob(['p23'])],
    ])
    const source_rows = [
      item(1, [2, 3] as unknown as Item['original'], { title: 'outer', tags: [gallery_tag_id] }),
      item(2, [20, 21] as unknown as Item['original'], { title: '2', tags: [gallery_tag_id] }),
      item(3, [22, 23] as unknown as Item['original'], { title: '1', tags: [gallery_tag_id] }),
      item(20, fileid('p20.jpg'), { title: '10.jpg' }),
      item(21, fileid('p21.jpg'), { title: '2.jpg' }),
      item(22, fileid('p22.jpg'), { title: '10.jpg' }),
      item(23, fileid('p23.jpg'), { title: '2.jpg' }),
    ]
    const source = source_from(source_rows, page_files, gallery_tags)
    const plan = await build_migration_plan([itemID(1)], source)
    const fake = make_target()

    const report = await execute_v3_migration(plan, source, fake.target)

    const target_id_by_source = new Map(report.created_items.map(row => [row.source_id, row.target_id]))
    const children_of = (title: string) => {
      const payload = fake.payloads.find(candidate => candidate.title === title)
      if (payload === undefined || !('children' in payload)) {
        throw new Error(`${title} payload missing children`)
      }
      return payload.children
    }
    expect(children_of('2')).toEqual([21, 20].map(source_id => target_id_by_source.get(source_id)))
    expect(children_of('1')).toEqual([23, 22].map(source_id => target_id_by_source.get(source_id)))
    expect(children_of('outer')).toEqual([3, 2].map(source_id => target_id_by_source.get(source_id)))
    expect(fake.payloads.find(payload => payload.title === '2')).toMatchObject({ kind: 'gallery' })
    expect(fake.payloads.find(payload => payload.title === '1')).toMatchObject({ kind: 'gallery' })
    expect(fake.payloads.find(payload => payload.title === 'outer')).toMatchObject({ kind: 'default' })
  })

  test('does not reorder when a media/gallery Item has no children', async () => {
    const gallery_tag_id = 30
    const gallery_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'media/gallery', attributes: {} }],
    ])
    const source_rows = [
      item(1, [] as unknown as Item['original'], {
        title: 'empty-gallery',
        tags: [gallery_tag_id],
      }),
    ]
    const source = source_from(source_rows, new Map(), gallery_tags)
    const parent = source_rows[0]!
    const plan = await build_migration_plan([parent.id], source)
    const fake = make_target()

    await execute_v3_migration(plan, source, fake.target)

    expect(parent.original).toEqual([])
    expect(fake.payloads[0]).toMatchObject({
      role: 'entity',
      kind: 'default',
      children: [],
    })
  })

  test('writes target viewed_at from update_date for a gallery Item that is viewed and has children', async () => {
    const gallery_tag_id = 30
    const viewed_tag_id = 31
    const source_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'Media/Gallery', attributes: {} }],
      [viewed_tag_id, { id: tagID(viewed_tag_id), name: 'Status/Viewed', attributes: {} }],
    ])
    const update_date = new Date('2024-07-08T09:10:11.333Z')
    const source_attributes: Attributes = {
      viewed_at: 'legacy',
      nested: { viewed_at: 'keep' },
      book_texture: { version: 2, mode: 'complete' },
    }
    const source_rows = [
      item(10, [11, 12] as unknown as Item['original'], {
        title: 'viewed-gallery',
        tags: [gallery_tag_id, viewed_tag_id],
        attributes: source_attributes,
        update_date,
      }),
      item(11, fileid('2.jpg'), { title: '2.jpg' }),
      item(12, fileid('1.jpg'), { title: '1.jpg' }),
    ]
    const source_files = new Map<string, Blob>([
      ['2.jpg', new Blob(['2'])],
      ['1.jpg', new Blob(['1'])],
    ])
    const source = source_from(source_rows, source_files, source_tags)
    const plan = await build_migration_plan([itemID(10)], source)
    const fake = make_target()

    await execute_v3_migration(plan, source, fake.target)

    const parent_payload = fake.payloads.find(payload => payload.title === 'viewed-gallery')
    if (parent_payload === undefined) throw new Error('viewed gallery payload missing')
    expect(parent_payload).toMatchObject({
      attributes: {
        viewed_at: update_date.getTime(),
        nested: { viewed_at: 'keep' },
      },
      update_date: update_date.toISOString(),
      tags: [700, 701, 702, 703],
    })
    expect('book_texture' in parent_payload.attributes).toBe(false)
    expect(source_rows[0]!.attributes).toBe(source_attributes)
    expect(source_attributes).toEqual({
      viewed_at: 'legacy',
      nested: { viewed_at: 'keep' },
      book_texture: { version: 2, mode: 'complete' },
    })
    expect(source_rows[0]!.update_date).toBe(update_date)
    expect(source_rows[0]!.tags).toEqual([gallery_tag_id, viewed_tag_id])
  })

  test('applies the viewed rule per Item and ignores missing gallery, status or direct children', async () => {
    const gallery_tag_id = 30
    const viewed_tag_id = 31
    const source_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'media/gallery', attributes: {} }],
      [viewed_tag_id, { id: tagID(viewed_tag_id), name: 'status/Viewed', attributes: {} }],
    ])
    const inner_update_date = new Date('2023-02-03T04:05:06.700Z')
    const source_rows = [
      item(20, [21] as unknown as Item['original'], {
        title: 'viewed-without-gallery',
        tags: [viewed_tag_id],
        attributes: { viewed_at: 'keep-20' },
      }),
      item(21, fileid('a.jpg'), { title: 'a.jpg' }),
      item(30, [31] as unknown as Item['original'], {
        title: 'gallery-without-status',
        tags: [gallery_tag_id],
        attributes: { viewed_at: 'keep-30' },
      }),
      item(31, fileid('b.jpg'), { title: 'b.jpg', tags: [viewed_tag_id] }),
      item(40, [] as unknown as Item['original'], {
        title: 'empty-gallery',
        tags: [gallery_tag_id, viewed_tag_id],
        attributes: { viewed_at: 'keep-40' },
      }),
      item(60, [61] as unknown as Item['original'], {
        title: 'outer-not-gallery',
        tags: [viewed_tag_id],
        attributes: { viewed_at: 'keep-60' },
      }),
      item(61, [62] as unknown as Item['original'], {
        title: 'inner-viewed-gallery',
        tags: [gallery_tag_id, viewed_tag_id],
        attributes: { viewed_at: 'old-inner' },
        update_date: inner_update_date,
      }),
      item(62, fileid('d.jpg'), { title: 'd.jpg' }),
      item(70, [71] as unknown as Item['original'], {
        title: 'epoch-gallery',
        tags: [gallery_tag_id, viewed_tag_id],
        attributes: {},
      }),
      item(71, fileid('e.jpg'), { title: 'e.jpg' }),
    ]
    const source_files = new Map<string, Blob>(
      ['a.jpg', 'b.jpg', 'd.jpg', 'e.jpg'].map(name => [name, new Blob([name])]),
    )
    const source = source_from(source_rows, source_files, source_tags)
    const plan = await build_migration_plan(
      [itemID(20), itemID(30), itemID(40), itemID(60), itemID(70)],
      source,
    )
    const fake = make_target()

    await execute_v3_migration(plan, source, fake.target)

    const attributes_of = (title: string) => {
      const payload = fake.payloads.find(candidate => candidate.title === title)
      if (payload === undefined) throw new Error(`${title} payload missing`)
      return payload.attributes
    }
    expect(attributes_of('viewed-without-gallery')).toEqual({ viewed_at: 'keep-20' })
    expect(attributes_of('gallery-without-status')).toEqual({ viewed_at: 'keep-30' })
    expect(attributes_of('empty-gallery')).toEqual({ viewed_at: 'keep-40' })
    expect(attributes_of('outer-not-gallery')).toEqual({ viewed_at: 'keep-60' })
    expect(attributes_of('inner-viewed-gallery')).toEqual({
      viewed_at: inner_update_date.getTime(),
    })
    expect(attributes_of('epoch-gallery')).toEqual({ viewed_at: 0 })
    expect(attributes_of('a.jpg')).toEqual({})
    expect(attributes_of('b.jpg')).toEqual({})
    expect(attributes_of('d.jpg')).toEqual({})
    expect(attributes_of('e.jpg')).toEqual({})
  })

  test('writes viewed_at independently of the source/hitomi gallery sorting decision', async () => {
    const gallery_tag_id = 30
    const hitomi_tag_id = 31
    const viewed_tag_id = 32
    const source_tags = new Map<number, Tag>([
      [gallery_tag_id, { id: tagID(gallery_tag_id), name: 'media/gallery', attributes: {} }],
      [hitomi_tag_id, { id: tagID(hitomi_tag_id), name: 'source/hitomi', attributes: {} }],
      [viewed_tag_id, { id: tagID(viewed_tag_id), name: 'status/Viewed', attributes: {} }],
    ])
    const update_date = new Date('2022-03-04T05:06:07.890Z')
    const source_rows = [
      item(10, [100, 102, 101] as unknown as Item['original'], {
        title: 'hitomi-viewed-gallery',
        tags: [gallery_tag_id, hitomi_tag_id, viewed_tag_id],
        update_date,
      }),
      item(100, fileid('10.jpg'), { title: '10.jpg' }),
      item(101, fileid('2.jpg'), { title: '2.jpg' }),
      item(102, fileid('1.jpg'), { title: '1.jpg' }),
    ]
    const source_files = new Map<string, Blob>([
      ['10.jpg', new Blob(['10'])],
      ['2.jpg', new Blob(['2'])],
      ['1.jpg', new Blob(['1'])],
    ])
    const source = source_from(source_rows, source_files, source_tags)
    const plan = await build_migration_plan([itemID(10)], source)
    const fake = make_target()

    const report = await execute_v3_migration(plan, source, fake.target)

    const target_id_by_source = new Map(report.created_items.map(row => [row.source_id, row.target_id]))
    const parent_payload = fake.payloads.find(payload => payload.title === 'hitomi-viewed-gallery')
    expect(parent_payload).toMatchObject({
      attributes: { viewed_at: update_date.getTime() },
      update_date: update_date.toISOString(),
      children: [100, 102, 101].map(source_id => target_id_by_source.get(source_id)),
    })
    expect(source_rows[0]!.original).toEqual([100, 102, 101])
  })

  test('rejects every invalid target-bound date during planning', async () => {
    const source_rows = [
      item(1, null, { title: 'bad-create', create_date: new Date(Number.NaN) }),
      item(2, null, { title: 'bad-update', update_date: 'not-a-date' as unknown as Date }),
      item(3, null, { title: 'bad-release', release_date: new Date(Number.NaN) }),
    ]

    await expect(build_migration_plan(
      [itemID(1), itemID(2), itemID(3)],
      source_from(source_rows),
    )).rejects.toThrow(
      '迁移已停止：以下源 Item 的日期无效，未向目标仓库写入任何数据：' +
      'Item(id=1, title="bad-create") 的 create_date；' +
      'Item(id=2, title="bad-update") 的 update_date；' +
      'Item(id=3, title="bad-release") 的 release_date。请修正源日期后再迁移',
    )
  })

  test('direct execution validates dates before target verification or any write', async () => {
    const invalid_item = item(90, null, {
      title: 'direct-invalid',
      update_date: new Date(Number.NaN),
    })
    const plan: MigrationPlan = {
      root_ids: [invalid_item.id],
      nodes: [{
        item: invalid_item,
        entity_kind: 'default',
        kind_from_children: false,
      }],
      tag_ids: [],
    }
    const fake = make_target()

    await expect(execute_v3_migration(plan, source_from([invalid_item]), fake.target)).rejects.toThrow(
      '迁移已停止：以下源 Item 的日期无效，未向目标仓库写入任何数据：' +
      'Item(id=90, title="direct-invalid") 的 update_date。请修正源日期后再迁移',
    )
    expect(fake.calls).toEqual([])
  })

  test('creates gallery only when every direct child becomes an image Item', async () => {
    const image_files = new Map<string, Blob>([
      ...files,
      ['5.jpg', new Blob(['image-2'])],
    ])
    const source_rows = [
      item(1, [2, 3] as unknown as Item['original'], { title: 'image-gallery' }),
      item(2, fileid('4.jpg'), { title: '10.jpg' }),
      item(3, fileid('5.jpg'), { title: '2.jpg' }),
    ]
    // The v3 gallery kind is derived from image children, not from a source
    // media/gallery tag, so these deliberately unsorted titles keep source order.
    const source = source_from(source_rows, image_files)
    const plan = await build_migration_plan([itemID(1)], source)
    const fake = make_target()

    await execute_v3_migration(plan, source, fake.target)

    expect(fake.payloads.find(payload => payload.title === 'image-gallery')).toMatchObject({
      role: 'entity',
      kind: 'gallery',
      children: [900, 901],
    })
  })

  test('uses actual v3 child roles for default and handles nested or empty children', async () => {
    const image_files = new Map<string, Blob>([
      ...files,
      ['5.jpg', new Blob(['image-2'])],
    ])

    // Both FileIDs end in .jpg, but the target reports the second upload as a
    // non-image, so the parent must be default rather than gallery.
    const mixed_source_rows = [
      item(1, [2, 3] as unknown as Item['original'], { title: 'mixed-by-actual-role' }),
      item(2, fileid('4.jpg')),
      item(3, fileid('5.jpg')),
    ]
    const mixed_source = source_from(mixed_source_rows, image_files)
    const mixed_plan = await build_migration_plan([itemID(1)], mixed_source)
    const mixed_fake = make_target()
    const mixed_target: V3MigrationTarget = {
      ...mixed_fake.target,
      async upload_blob(file, filename) {
        if (filename === '5.jpg') {
          return { id: '$blob_5.jpg', size: 5, mime: 'text/plain', width: null, height: null }
        }
        return mixed_fake.target.upload_blob(file, filename)
      },
    }
    await execute_v3_migration(mixed_plan, mixed_source, mixed_target)
    expect(mixed_fake.payloads.find(payload => payload.title === 'mixed-by-actual-role')).toMatchObject({
      role: 'entity',
      kind: 'default',
    })

    const nested_source_rows = [
      item(1, [2, 4] as unknown as Item['original'], { title: 'outer-default' }),
      item(2, [3] as unknown as Item['original'], { title: 'inner-gallery' }),
      item(3, fileid('4.jpg')),
      item(4, fileid('5.jpg')),
    ]
    const nested_source = source_from(nested_source_rows, image_files)
    const nested_plan = await build_migration_plan([itemID(1)], nested_source)
    const nested_fake = make_target()
    await execute_v3_migration(nested_plan, nested_source, nested_fake.target)
    expect(nested_fake.payloads.find(payload => payload.title === 'inner-gallery')).toMatchObject({
      role: 'entity',
      kind: 'gallery',
    })
    expect(nested_fake.payloads.find(payload => payload.title === 'outer-default')).toMatchObject({
      role: 'entity',
      kind: 'default',
    })

    const empty_source_rows = [
      item(1, [] as unknown as Item['original'], { title: 'empty-default' }),
    ]
    const empty_source = source_from(empty_source_rows)
    const empty_plan = await build_migration_plan([itemID(1)], empty_source)
    const empty_fake = make_target()
    await execute_v3_migration(empty_plan, empty_source, empty_fake.target)
    expect(empty_fake.payloads.find(payload => payload.title === 'empty-default')).toMatchObject({
      role: 'entity',
      kind: 'default',
    })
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
    const item_dates = {
      create_date: '2011-01-02T03:04:05.678Z',
      update_date: '2012-02-03T04:05:06.789Z',
      release_date: null,
    }
    const fetcher: FetchLike = async (input, init) => {
      const url = String(input)
      requests.push({ url, init })
      if (url.endsWith('/action')) {
        const body = JSON.parse(String(init?.body)) as { action: string }
        if (body.action === 'getBlobGcStatus') return new Response(JSON.stringify({ ready: true, registered: 2 }))
        if (body.action === 'getTagIfNoexistsWillCreateIt') return new Response(JSON.stringify({ id: 7, title: 'tag' }))
        if (body.action === 'addItemWithDates') return new Response(JSON.stringify({ id: 33 }))
        if (body.action === 'getItems') return new Response(JSON.stringify([{ id: 33, tags: [7] }]))
        if (body.action === 'removeItemTagsWithoutUpdateDate') {
          return new Response(JSON.stringify({ message: 'done' }))
        }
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
      role: 'image', blob_id: '$blob_abc', title: 'a', attributes: {}, tags: [7], ...item_dates,
    })).toEqual({ id: 33 })
    expect(await client.get_items([33])).toEqual([{ id: 33, tags: [7] }])
    await client.remove_item_tags_without_update_date(33, [7, 9])

    expect(requests.map(request => request.url)).toEqual([
      'http://localhost:45000/action',
      'http://localhost:45000/action',
      'http://localhost:45000/blobs',
      'http://localhost:45000/action',
      'http://localhost:45000/action',
      'http://localhost:45000/action',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({ action: 'getBlobGcStatus' })
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ action: 'getTagIfNoexistsWillCreateIt', payload: 'tag' })
    const form = requests[2].init?.body as FormData
    expect(form.get('file')?.constructor.name).toBe('File')
    expect((form.get('file') as File).name).toBe('a.png')
    expect(JSON.parse(String(requests[3].init?.body))).toMatchObject({
      action: 'addItemWithDates',
      payload: { role: 'image', blob_id: '$blob_abc', title: 'a', tags: [7], ...item_dates },
    })
    expect(JSON.parse(String(requests[4].init?.body))).toEqual({ action: 'getItems', payload: [33] })
    expect(JSON.parse(String(requests[5].init?.body))).toEqual({
      action: 'removeItemTagsWithoutUpdateDate', payload: { id: 33, tag_ids: [7, 9] },
    })
  })

  test('sends addItemWithDatesBatching as one action and validates per-item results', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const item_dates = {
      create_date: '2011-01-02T03:04:05.678Z',
      update_date: '2012-02-03T04:05:06.789Z',
      release_date: null,
    }
    const inputs: V3AddItemInput[] = [
      { role: 'image', blob_id: '$blob_a', title: 'first', attributes: {}, tags: [7], ...item_dates },
      { role: 'entity', kind: 'manga', title: 'second', attributes: {}, tags: [7], ...item_dates },
    ]
    const fetcher: FetchLike = async (input, init) => {
      requests.push({ url: String(input), init })
      return new Response(JSON.stringify([
        { ok: true, id: 41 },
        { ok: false, status: 400, message: 'second failed' },
      ]))
    }
    const client = new V3MigrationClient('http://localhost:45000', fetcher)

    await expect(client.add_items_batching(inputs)).resolves.toEqual([
      { ok: true, id: 41 },
      { ok: false, status: 400, message: 'second failed' },
    ])
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe('http://localhost:45000/action')
    expect(JSON.parse(String(requests[0]!.init?.body))).toEqual({
      action: 'addItemWithDatesBatching',
      payload: inputs,
    })

    const malformed = new V3MigrationClient(
      'http://localhost:45000',
      async () => new Response(JSON.stringify([{ ok: true }])),
    )
    await expect(malformed.add_items_batching([inputs[0]!]))
      .rejects.toThrow(/addItemWithDatesBatching 第 0 项成功响应缺少 id/)
  })

  test('sends local paths to FileID2Blob and validates blob results', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const inputs: V3FileID2BlobInput[] = [
      { file_id: '1.jpg', path: '/v2-files/1.jpg' },
      { file_id: '2.txt', path: '/v2-files/2.txt' },
    ]
    const fetcher: FetchLike = async (input, init) => {
      requests.push({ url: String(input), init })
      return new Response(JSON.stringify([
        {
          result: 'done',
          file_id: '1.jpg',
          path: '/v2-files/1.jpg',
          blob: { id: '$blob_abc', size: 3, mime: 'image/jpeg', width: 2, height: 3 },
        },
        { result: 'failure', cause: 'cannot read 2.txt' },
      ]))
    }
    const client = new V3MigrationClient('http://localhost:45000', fetcher)

    await expect(client.fileid2blob(inputs)).resolves.toEqual([
      {
        result: 'done',
        file_id: '1.jpg',
        path: '/v2-files/1.jpg',
        blob: { id: '$blob_abc', size: 3, mime: 'image/jpeg', width: 2, height: 3 },
      },
      { result: 'failure', cause: 'cannot read 2.txt' },
    ])
    expect(requests).toHaveLength(1)
    expect(JSON.parse(String(requests[0]!.init?.body))).toEqual({
      action: 'FileID2Blob',
      payload: inputs,
    })

    const malformed = new V3MigrationClient(
      'http://localhost:45000',
      async () => new Response(JSON.stringify([{ result: 'done' }])),
    )
    await expect(malformed.fileid2blob([inputs[0]!]))
      .rejects.toThrow(/FileID2Blob 第 0 项成功响应无效/)
  })

  test('fails instead of falling back to addItem when addItemWithDates is unavailable', async () => {
    const actions: string[] = []
    const fetcher: FetchLike = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { action: string }
      actions.push(body.action)
      return new Response(JSON.stringify({ message: `unknown ACTION: ${body.action}` }), { status: 400 })
    }
    const client = new V3MigrationClient('http://localhost:45000', fetcher)
    await expect(client.add_item({
      role: 'image',
      blob_id: '$blob_abc',
      title: 'a',
      attributes: {},
      tags: [],
      create_date: '2011-01-02T03:04:05.678Z',
      update_date: '2012-02-03T04:05:06.789Z',
      release_date: null,
    })).rejects.toThrow(/addItemWithDates.*unknown ACTION: addItemWithDates/)
    expect(actions).toEqual(['addItemWithDates'])
  })

  test('a non-v3 target fails the handshake without being treated as an addItem error', async () => {
    const fetcher: FetchLike = async () => new Response(JSON.stringify({ message: 'unknown ACTION' }), { status: 400 })
    await expect(new V3MigrationClient('http://localhost:45001', fetcher).verify()).rejects.toThrow(/无法连接 v3 repository API/)
  })
})
