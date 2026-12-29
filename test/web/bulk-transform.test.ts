import { itemID, type Item } from '../../src/shared/item'
import { tagID, type Tag } from '../../src/shared/tag'
import { buildContentPolicyFilter } from '../../src/web/content-policy'
import {
  apply_bulk_tag_steps,
  describe_bulk_step,
  format_bulk_replace_missing_source_behavior,
  get_bulk_transform_status_label,
  plan_bulk_transform,
  run_bulk_transform,
  run_bulk_transform_ids,
  validate_bulk_steps,
  type BulkTagStep,
} from '../../src/web/views/BulkTransform/bulk-transform'
import { build_bulk_transform_filter_groups } from '../../src/web/views/BulkTransform/bulk-transform-filters'
import { buildQueryViewExclusion } from '../../src/web/views/RankQuery/query'
import { makeItemView } from './item-view-fixtures'

function make_tag(id: number, name: string): Tag {
  return { id: tagID(id), title: name, attributes: {} } as Tag
}

function make_item(id: number, tags: number[]): Item {
  return makeItemView({
    id: itemID(id),
    tags: tags.map(tagID),
  })
}

const tag_a = make_tag(1, 'tag/a')
const tag_b = make_tag(2, 'tag/b')
const tag_c = make_tag(3, 'tag/c')
const tag_d = make_tag(4, 'tag/d')

test('applies remove, append, and in-place replace while keeping other tags ordered', () => {
  const steps: BulkTagStep[] = [
    { id: 1, kind: 'remove', tag: tag_b },
    { id: 2, kind: 'append', tag: tag_c },
    { id: 3, kind: 'replace', from: tag_a, to: tag_d, when_source_missing: 'do_nothing' },
  ]
  expect(apply_bulk_tag_steps([tag_a.id, tag_b.id, tag_c.id], steps))
    .toEqual([tag_d.id, tag_c.id])
})

test('replace keeps the source position, but removes the old tag if the target already exists', () => {
  expect(apply_bulk_tag_steps(
    [tag_a.id, tag_b.id, tag_c.id],
    [{ id: 1, kind: 'replace', from: tag_b, to: tag_d, when_source_missing: 'do_nothing' }],
  )).toEqual([tag_a.id, tag_d.id, tag_c.id])
  expect(apply_bulk_tag_steps(
    [tag_a.id, tag_b.id, tag_c.id],
    [{ id: 1, kind: 'replace', from: tag_b, to: tag_c, when_source_missing: 'do_nothing' }],
  )).toEqual([tag_a.id, tag_c.id])
  expect(apply_bulk_tag_steps(
    [tag_a.id],
    [{ id: 1, kind: 'replace', from: tag_b, to: tag_c, when_source_missing: 'do_nothing' }],
  )).toEqual([tag_a.id])
})

test('replace can append the target tag when the source tag is missing', () => {
  const replace = (
    when_source_missing: 'append_target' | 'do_nothing',
  ): BulkTagStep[] => [{
    id: 1,
    kind: 'replace',
    from: tag_b,
    to: tag_d,
    when_source_missing,
  }]

  expect(apply_bulk_tag_steps([tag_a.id], replace('do_nothing')))
    .toEqual([tag_a.id])
  expect(apply_bulk_tag_steps([tag_a.id], replace('append_target')))
    .toEqual([tag_a.id, tag_d.id])
  expect(apply_bulk_tag_steps([tag_a.id, tag_d.id], replace('append_target')))
    .toEqual([tag_a.id, tag_d.id])
})

test('replace missing-source behavior does not affect replacements with a source', () => {
  for (const when_source_missing of ['do_nothing', 'append_target'] as const) {
    expect(apply_bulk_tag_steps(
      [tag_a.id, tag_b.id, tag_c.id],
      [{ id: 1, kind: 'replace', from: tag_b, to: tag_d, when_source_missing }],
    )).toEqual([tag_a.id, tag_d.id, tag_c.id])
  }
})

test('replace checks the source tag after earlier steps have run', () => {
  const steps: BulkTagStep[] = [
    { id: 1, kind: 'remove', tag: tag_b },
    {
      id: 2,
      kind: 'replace',
      from: tag_b,
      to: tag_d,
      when_source_missing: 'append_target',
    },
  ]

  expect(apply_bulk_tag_steps([tag_a.id, tag_b.id], steps))
    .toEqual([tag_a.id, tag_d.id])
})

test('describes the missing-source replacement behavior in the confirm summary', () => {
  expect(describe_bulk_step({
    id: 1,
    kind: 'replace',
    from: tag_b,
    to: tag_d,
    when_source_missing: 'append_target',
  })).toContain('当无法找到「tag/b」时，要追加「tag/d」')
  expect(describe_bulk_step({
    id: 1,
    kind: 'replace',
    from: tag_b,
    to: tag_d,
    when_source_missing: 'do_nothing',
  })).toContain('当无法找到「tag/b」时，要什么都不做')
})

test('missing-source behavior uses the target tag name with a 目标标签 fallback', () => {
  expect(format_bulk_replace_missing_source_behavior('append_target', null))
    .toBe('追加「目标标签」')
  expect(format_bulk_replace_missing_source_behavior('append_target', 'tag/d'))
    .toBe('追加「tag/d」')
  expect(format_bulk_replace_missing_source_behavior('do_nothing', null))
    .toBe('什么都不做')
})

test('append is idempotent, replace rejects identical tags, and steps have order', () => {
  expect(apply_bulk_tag_steps(
    [tag_a.id, tag_b.id],
    [{ id: 1, kind: 'append', tag: tag_b }],
  )).toEqual([tag_a.id, tag_b.id])

  const remove_then_append: BulkTagStep[] = [
    { id: 1, kind: 'remove', tag: tag_a },
    { id: 2, kind: 'append', tag: tag_a },
  ]
  const append_then_remove: BulkTagStep[] = [
    { id: 1, kind: 'append', tag: tag_a },
    { id: 2, kind: 'remove', tag: tag_a },
  ]
  expect(apply_bulk_tag_steps([tag_a.id, tag_b.id], remove_then_append))
    .toEqual([tag_b.id, tag_a.id])
  expect(apply_bulk_tag_steps([tag_a.id, tag_b.id], append_then_remove))
    .toEqual([tag_b.id])
})

test('validates empty steps and same-tag replacements', () => {
  expect(validate_bulk_steps([])).toBe('请至少添加一个步骤')
  expect(validate_bulk_steps([
    { id: 1, kind: 'replace', from: tag_a, to: tag_a, when_source_missing: 'do_nothing' },
  ])).toBe('替换步骤的前后标签不能相同')
  expect(validate_bulk_steps([
    { id: 1, kind: 'replace', from: tag_a, to: tag_b, when_source_missing: 'do_nothing' },
  ])).toBeNull()
})

test('bulk candidate filters do not include the global content policy', () => {
  const user_filter = {
    logic: 'and' as const,
    invert: false,
    rules: [{
      name: 'has_tag' as const,
      input: tagID(4),
      logic: 'and' as const,
      invert: false,
    }],
  }
  const content_filter = buildContentPolicyFilter('sfw', tagID(18))
  const groups = build_bulk_transform_filter_groups([user_filter])

  expect(groups).toEqual([user_filter, buildQueryViewExclusion()])
  expect(groups).not.toContainEqual(content_filter)
})

test('plan only includes items whose tags changed', () => {
  const items = [
    make_item(1, [tag_a.id, tag_b.id]),
    make_item(2, [tag_a.id]),
    make_item(3, [tag_a.id, tag_c.id]),
    make_item(4, [tag_a.id, tag_d.id]),
  ]
  const plan = plan_bulk_transform(items, [
    { id: 1, kind: 'remove', tag: tag_c },
    { id: 2, kind: 'append', tag: tag_d },
  ])
  expect(plan.map(({ item, next_tags }) => ({
    id: item.id,
    tags: next_tags,
  }))).toEqual([
    { id: 1, tags: [tag_a.id, tag_b.id, tag_d.id] },
    { id: 2, tags: [tag_a.id, tag_d.id] },
    { id: 3, tags: [tag_a.id, tag_d.id] },
  ])
})

test('runner locks, updates changed items sequentially, and always unlocks', async () => {
  const items = [
    make_item(1, [tag_a.id, tag_b.id]),
    make_item(2, [tag_a.id, tag_c.id]),
    make_item(3, [tag_a.id, tag_b.id]),
  ]
  const calls: string[] = []
  const request = async (
    action: 'lock' | 'unlock' | 'updateInLock',
    payload?: { id: number; data: { tags: number[] } },
  ) => {
    calls.push(`${action}${action === 'updateInLock' ? `:${payload?.id}` : ''}`)
    if (action === 'updateInLock' && payload !== undefined) {
      const item = items.find(item => item.id === payload.id)
      item!.tags = payload.data.tags as Item['tags']
    }
  }

  const result = await run_bulk_transform({
    items,
    steps: [
      { id: 1, kind: 'remove', tag: tag_b },
      { id: 2, kind: 'append', tag: tag_c },
    ],
    request,
    wait: async () => undefined,
    should_stop: () => false,
    unlock_every: 100,
  })

  expect(calls).toEqual([
    'lock',
    'updateInLock:1',
    'updateInLock:3',
    'unlock',
  ])
  expect(result).toMatchObject({
    total: 3,
    planned: 2,
    skipped: 1,
    updated: 2,
    failed: 0,
    stopped: false,
  })
  expect(items.map(item => item.tags)).toEqual([
    [tag_a.id, tag_c.id],
    [tag_a.id, tag_c.id],
    [tag_a.id, tag_c.id],
  ])
})

test('runner unlocks every batch, waits, then relocks and continues', async () => {
  const items = Array.from(
    { length: 7 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  const calls: string[] = []
  const waits: number[] = []
  let locked = false

  const request = async (
    action: 'lock' | 'unlock' | 'updateInLock',
    payload?: { id: number; data: { tags: number[] } },
  ) => {
    calls.push(action)
    if (action === 'lock') {
      locked = true
    } else if (action === 'unlock') {
      locked = false
    } else {
      expect(locked).toBe(true)
      const item = items.find(item => item.id === payload!.id)!
      item.tags = payload!.data.tags as Item['tags']
    }
  }

  const result = await run_bulk_transform({
    items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request,
    wait: async ms => {
      waits.push(ms)
    },
    should_stop: () => false,
    unlock_every: 3,
    relock_delay_ms: 5,
  })

  expect(calls).toEqual([
    'lock',
    'updateInLock', 'updateInLock', 'updateInLock',
    'unlock',
    'lock',
    'updateInLock', 'updateInLock', 'updateInLock',
    'unlock',
    'lock',
    'updateInLock',
    'unlock',
  ])
  expect(waits).toEqual([5, 5])
  expect(result).toMatchObject({
    updated: 7,
    failed: 0,
    relocks: 2,
    stopped: false,
  })
  expect(items.every(item => item.tags.includes(tag_b.id))).toBe(true)
})

test('runner releases the lock after an update error and reports the failed item', async () => {
  const items = [
    make_item(1, [tag_a.id]),
    make_item(2, [tag_a.id]),
  ]
  const calls: string[] = []
  const request = async (
    action: 'lock' | 'unlock' | 'updateInLock',
    payload?: { id: number; data: { tags: number[] } },
  ) => {
    calls.push(action)
    if (action === 'updateInLock' && payload?.id === 1) {
      throw new Error('boom')
    }
  }

  const error_spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    await expect(run_bulk_transform({
      items,
      steps: [{ id: 1, kind: 'append', tag: tag_b }],
      request,
      wait: async () => undefined,
      should_stop: () => false,
    })).resolves.toMatchObject({
      updated: 1,
      failed: 1,
      failed_item_ids: [1],
    })
  } finally {
    error_spy.mockRestore()
  }
  expect(calls).toEqual([
    'lock',
    'updateInLock',
    'updateInLock',
    'unlock',
  ])
})

test('runner stops before the next item and unlocks, and stop during wait avoids relock', async () => {
  const items = Array.from(
    { length: 5 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  let stopped = false
  let updates = 0
  const calls: string[] = []
  const request = async (
    action: 'lock' | 'unlock' | 'updateInLock',
  ) => {
    calls.push(action)
    if (action === 'updateInLock') {
      updates += 1
      stopped = true
    }
  }

  const first = await run_bulk_transform({
    items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request,
    wait: async () => undefined,
    should_stop: () => stopped,
  })
  expect(first.stopped).toBe(true)
  expect(first.updated).toBe(1)
  expect(calls).toEqual(['lock', 'updateInLock', 'unlock'])

  calls.length = 0
  stopped = false
  const wait_stop_items = Array.from(
    { length: 3 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  const wait_calls: string[] = []
  const second = await run_bulk_transform({
    items: wait_stop_items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request: async action => {
      wait_calls.push(action)
    },
    wait: async () => {
      stopped = true
    },
    should_stop: () => stopped,
    unlock_every: 2,
    relock_delay_ms: 5,
  })
  expect(second.stopped).toBe(true)
  expect(wait_calls).toEqual([
    'lock',
    'updateInLock', 'updateInLock',
    'unlock',
  ])
})

test('runner reports an unlock failure with an explicit warning', async () => {
  const items = [make_item(1, [tag_a.id])]
  const calls: string[] = []
  const error_spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    await expect(run_bulk_transform({
      items,
      steps: [{ id: 1, kind: 'append', tag: tag_b }],
      request: async action => {
        calls.push(action)
        if (action === 'unlock') {
          throw new Error('unlock failed')
        }
      },
      wait: async () => undefined,
      should_stop: () => false,
    })).rejects.toThrow('解锁失败，存储库可能仍处于锁定状态：unlock failed')
  } finally {
    error_spy.mockRestore()
  }
  expect(calls).toEqual(['lock', 'updateInLock', 'unlock'])
})

test('runner runs up to the requested number of updates concurrently', async () => {
  const items = Array.from(
    { length: 10 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  let active_updates = 0
  let max_active_updates = 0

  const result = await run_bulk_transform({
    items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request: async (action) => {
      if (action === 'updateInLock') {
        active_updates += 1
        max_active_updates = Math.max(max_active_updates, active_updates)
        await new Promise(resolve => setTimeout(resolve, 5))
        active_updates -= 1
      }
    },
    wait: async () => undefined,
    should_stop: () => false,
    concurrency: 3,
  })

  expect(result.updated).toBe(10)
  expect(result.failed).toBe(0)
  expect(max_active_updates).toBe(3)
  expect(active_updates).toBe(0)
})

test('runner never exceeds unlock_every per lock with high concurrency', async () => {
  const items = Array.from(
    { length: 8 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  let active_updates = 0
  let updates_in_lock = 0
  const updates_per_lock: number[] = []
  let lock_count = 0
  let unlock_count = 0

  const result = await run_bulk_transform({
    items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request: async (action) => {
      if (action === 'lock') {
        lock_count += 1
        expect(updates_in_lock).toBe(0)
      } else if (action === 'updateInLock') {
        active_updates += 1
        updates_in_lock += 1
        expect(updates_in_lock).toBeLessThanOrEqual(3)
        await new Promise(resolve => setTimeout(resolve, 5))
        active_updates -= 1
      } else {
        unlock_count += 1
        expect(active_updates).toBe(0)
        updates_per_lock.push(updates_in_lock)
        updates_in_lock = 0
      }
    },
    wait: async () => undefined,
    should_stop: () => false,
    unlock_every: 3,
    concurrency: 4,
  })

  expect(result.updated).toBe(8)
  expect(result.relocks).toBe(2)
  expect(updates_per_lock).toEqual([3, 3, 2])
  expect(lock_count).toBe(3)
  expect(unlock_count).toBe(3)
})

test('runner keeps processing after individual failures in a concurrent batch', async () => {
  const items = Array.from(
    { length: 6 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  const error_spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const result = await run_bulk_transform({
      items,
      steps: [{ id: 1, kind: 'append', tag: tag_b }],
      request: async (action, payload) => {
        if (action === 'updateInLock' && (payload?.id === 1 || payload?.id === 3)) {
          throw new Error('boom')
        }
      },
      wait: async () => undefined,
      should_stop: () => false,
      concurrency: 3,
    })

    expect(result).toMatchObject({
      updated: 4,
      failed: 2,
      failed_item_ids: [1, 3],
      stopped: false,
    })
  } finally {
    error_spy.mockRestore()
  }
})

test('stopping a concurrent run finishes already-running Executor tasks and skips queued updates', async () => {
  const items = Array.from(
    { length: 6 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  let stop = false
  let update_calls = 0

  const result = await run_bulk_transform({
    items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request: async (action) => {
      if (action === 'updateInLock') {
        update_calls += 1
        if (update_calls >= 3) {
          stop = true
        }
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    },
    wait: async () => undefined,
    should_stop: () => stop,
    concurrency: 3,
  })

  expect(result.stopped).toBe(true)
  expect(result.processed).toBe(3)
  expect(result.updated).toBe(3)
  expect(update_calls).toBe(3)
})

test('stop during progress prevents queued Executor tasks from sending updates', async () => {
  const items = Array.from(
    { length: 6 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  let stop = false
  let update_calls = 0

  const result = await run_bulk_transform({
    items,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    request: async (action) => {
      if (action === 'updateInLock') {
        update_calls += 1
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    },
    wait: async () => undefined,
    should_stop: () => stop,
    on_progress: (progress) => {
      if (progress.processed >= 3) {
        stop = true
      }
    },
    concurrency: 3,
  })

  expect(result.stopped).toBe(true)
  expect(result.processed).toBe(update_calls)
  expect(result.updated).toBe(update_calls)
  expect(update_calls).toBeGreaterThanOrEqual(3)
  expect(update_calls).toBeLessThanOrEqual(5)
})

test('status label shows RELOCKING only while waiting to re-lock', () => {
  expect(get_bulk_transform_status_label(false, null)).toBe('等待')
  expect(get_bulk_transform_status_label(true, null)).toBe('PROCESSING')
  expect(get_bulk_transform_status_label(true, 'updating')).toBe('PROCESSING')
  expect(get_bulk_transform_status_label(true, 'waiting')).toBe('RELOCKING')
})

test('id runner loads planned IDs in chunks while locked and keeps match totals', async () => {
  const items = Array.from(
    { length: 5 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  const loaded_chunks: number[][] = []
  const events: string[] = []
  let locked = false
  const result = await run_bulk_transform_ids({
    ids: [1, 2, 3, 4, 5],
    total: 8,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    load_items: async (ids) => {
      loaded_chunks.push([...ids])
      expect(locked).toBe(true)
      return items.filter(item => ids.includes(item.id))
    },
    request: async (action) => {
      events.push(action)
      if (action === 'lock') {
        locked = true
      } else if (action === 'unlock') {
        locked = false
      }
    },
    wait: async () => undefined,
    should_stop: () => false,
    chunk_size: 2,
    concurrency: 2,
  })

  expect(loaded_chunks).toEqual([[1, 2], [3, 4], [5]])
  expect(events).toEqual([
    'lock',
    'updateInLock', 'updateInLock',
    'updateInLock', 'updateInLock',
    'updateInLock',
    'unlock',
  ])
  expect(result).toMatchObject({
    total: 8,
    planned: 5,
    skipped: 3,
    processed: 5,
    updated: 5,
    failed: 0,
    stopped: false,
  })
})

test('id runner stops without loading the next chunk after an in-flight batch', async () => {
  const items = Array.from(
    { length: 5 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  const loaded_chunks: number[][] = []
  let stop = false
  let update_calls = 0

  const result = await run_bulk_transform_ids({
    ids: [1, 2, 3, 4, 5],
    total: 5,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    load_items: async (ids) => {
      loaded_chunks.push([...ids])
      return items.filter(item => ids.includes(item.id))
    },
    request: async (action) => {
      if (action === 'updateInLock') {
        update_calls += 1
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    },
    wait: async () => undefined,
    should_stop: () => stop,
    on_progress: (progress) => {
      if (progress.processed >= 2) {
        stop = true
      }
    },
    chunk_size: 2,
    concurrency: 2,
  })

  expect(loaded_chunks).toEqual([[1, 2]])
  expect(result.stopped).toBe(true)
  expect(result.processed).toBe(2)
  expect(result.updated).toBe(2)
  expect(update_calls).toBe(2)
})

test('id runner honors unlock_every across chunk boundaries', async () => {
  const items = Array.from(
    { length: 5 },
    (_, index) => make_item(index + 1, [tag_a.id]),
  )
  let locked = false
  let updates_in_lock = 0
  const updates_per_lock: number[] = []

  const result = await run_bulk_transform_ids({
    ids: [1, 2, 3, 4, 5],
    total: 5,
    steps: [{ id: 1, kind: 'append', tag: tag_b }],
    load_items: async ids => items.filter(item => ids.includes(item.id)),
    request: async (action) => {
      if (action === 'lock') {
        locked = true
      } else if (action === 'unlock') {
        locked = false
        updates_per_lock.push(updates_in_lock)
        updates_in_lock = 0
      } else {
        expect(locked).toBe(true)
        updates_in_lock += 1
      }
    },
    wait: async () => undefined,
    should_stop: () => false,
    unlock_every: 2,
    chunk_size: 2,
  })

  expect(updates_per_lock).toEqual([2, 2, 1])
  expect(result.relocks).toBe(2)
  expect(result.updated).toBe(5)
})

test('runner sends complete field patches from item steps', async () => {
  const item = makeItemView({
    id: itemID(1),
    kind: 'manga',
    attributes: {},
    tags: [],
  })
  const updates: unknown[] = []
  const result = await run_bulk_transform({
    items: [item],
    steps: [
      { id: 1, kind: 'set_kind', value: 'author' },
      { id: 2, kind: 'set_attributes', source: 'literal', value: '{"x":1}' },
      {
        id: 3,
        kind: 'set_release_date',
        source: 'expression',
        value: 'new Date("2026-01-02T03:04:05.000Z")',
      },
    ],
    request: async (action, payload) => {
      if (action === 'updateInLock') {
        updates.push(payload)
      }
    },
    wait: async () => undefined,
    should_stop: () => false,
  })

  expect(updates).toEqual([{
    id: 1,
    data: {
      kind: 'author',
      attributes: { x: 1 },
      release_date: '2026-01-02T03:04:05.000Z',
    },
  }])
  expect(result.updated).toBe(1)
})
