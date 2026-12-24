import { createStore } from 'zustand/vanilla'
import { useStore } from 'zustand'
import { useStoreWithEqualityFn } from 'zustand/traditional'
import { useCallback, useLayoutEffect, useMemo, useState, type SetStateAction } from 'react'
import { item_tag_ids, type Item, type ItemID, type ContentItemPatch } from '../../shared/item'

type Changes = { items: number; tags: number; tree: number; relations: number }
export const changes = createStore<Changes>(() => ({ items: 0, tags: 0, tree: 0, relations: 0 }))
export const useChanges = (key: keyof Changes) => useStore(changes, state => state[key])

// A burst of mutations (multi-select, upload, bulk transform) needs one refresh per view.
const pending = new Set<keyof Changes>()
let timer: ReturnType<typeof setTimeout> | undefined
export function invalidate(...keys: (keyof Changes)[]) {
  keys.forEach(key => pending.add(key))
  if (timer !== undefined) return
  timer = setTimeout(() => {
    const next = { ...changes.getState() }
    for (const key of pending) next[key]++
    pending.clear()
    timer = undefined
    changes.setState(next)
  }, 75)
}

// The ordered query windows belong to panes. Only item identities and their latest
// server values are shared. A read started before a write cannot publish over it.
export class ItemCache {
  readonly store = createStore(() => new Map<ItemID, Item>())
  private pins = new Map<ItemID, number>()
  private writes = new Map<ItemID, Promise<unknown>>()
  private touched = new Map<ItemID, number>()
  private reads = new Map<string, Promise<unknown>>()
  private inflight = new Set<number>()
  private sequence = 0
  private epoch = 0

  pin(ids: ItemID[]) {
    for (const id of ids) this.pins.set(id, (this.pins.get(id) ?? 0) + 1)
    return () => {
      for (const id of ids) {
        const count = this.pins.get(id) ?? 0
        if (count > 1) this.pins.set(id, count - 1)
        else this.pins.delete(id)
      }
    }
  }

  get(id: ItemID) { return this.store.getState().get(id) }

  publish(items: readonly Item[], removed: readonly ItemID[] = [], read?: number) {
    const next = new Map(this.store.getState())
    if (read === undefined) this.epoch++
    const stamp = read ?? ++this.sequence
    for (const id of removed) {
      this.touched.set(id, stamp)
      next.delete(id)
    }
    for (const item of items) {
      if ((this.touched.get(item.id) ?? 0) > stamp) continue
      this.touched.set(item.id, stamp)
      const current = next.get(item.id)
      next.delete(item.id)
      // Reuse the object for unchanged rows so background loads don't reset editors.
      next.set(item.id, current && JSON.stringify(current) === JSON.stringify(item) ? current : item)
    }
    const limit = this.pins.size + Math.max(2048, items.length)
    for (const id of next.keys()) {
      if (next.size <= limit) break
      if (!this.pins.has(id) && !this.writes.has(id)) next.delete(id)
    }
    this.store.setState(next, true)
    if (!this.inflight.size) this.touched.clear()
  }

  read<T>(key: string, fetch: () => Promise<T>, extract: (value: T) => Item[]): Promise<T> {
    const signature = `${this.epoch}:${key}`
    const existing = this.reads.get(signature)
    if (existing) return existing as Promise<T>
    const stamp = ++this.sequence
    this.inflight.add(stamp)
    const task = fetch().then(value => {
      const rows = extract(value)
      if (rows.length) this.publish(rows, [], stamp)
      return value
    }).finally(() => {
      this.inflight.delete(stamp)
      this.reads.delete(signature)
      if (!this.inflight.size) this.touched.clear()
    })
    this.reads.set(signature, task)
    return task
  }

  enqueue<T>(id: ItemID, run: () => Promise<T>): Promise<T> {
    const previous = this.writes.get(id) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(run).finally(() => {
      if (this.writes.get(id) === next) this.writes.delete(id)
    })
    this.writes.set(id, next)
    return next
  }
}

export const itemCache = new ItemCache()

export function rebasePatch(base: Item, latest: Item, patch: ContentItemPatch): ContentItemPatch {
  if (base === latest) return patch
  const result = { ...patch }
  if (patch.tags) {
    const before = new Set(item_tag_ids(base))
    const requested = new Set(patch.tags)
    const current = item_tag_ids(latest)
    result.tags = [...new Set([
      ...patch.tags.filter(id => !before.has(id) || current.includes(id)),
      ...current.filter(id => !before.has(id) && !requested.has(id)),
    ])]
  }
  if (patch.attributes) {
    const attributes = { ...latest.attributes }
    for (const key of Object.keys(base.attributes)) {
      if (!Object.hasOwn(patch.attributes, key)) delete attributes[key]
    }
    for (const [key, value] of Object.entries(patch.attributes)) {
      if (JSON.stringify(base.attributes[key]) !== JSON.stringify(value)) attributes[key] = value
    }
    result.attributes = attributes
  }
  return result
}

export function useItemWindow() {
  const [ids, setIds] = useState<ItemID[]>([])
  useLayoutEffect(() => itemCache.pin(ids), [ids])
  const select = useMemo(() => (rows: Map<ItemID, Item>) => ids.flatMap(id => rows.get(id) ?? []), [ids])
  const items = useStoreWithEqualityFn(itemCache.store, select, (a, b) => a.length === b.length && a.every((row, i) => row === b[i]))
  const setItems = useCallback((update: SetStateAction<Item[]>) => {
    setIds(current => {
      const rows = typeof update === 'function' ? update(current.flatMap(id => itemCache.get(id) ?? [])) : update
      return rows.map(row => row.id)
    })
  }, [])
  return [items, setItems] as const
}
