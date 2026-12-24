import { isAxiosError } from 'axios'
import { createStore } from 'zustand/vanilla'
import type { ItemID, ItemText } from '../../../shared/item'
import { requestAction } from '../../api/action'

type Status = 'loading' | 'load-error' | 'saved' | 'dirty' | 'saving' | 'failed' | 'conflict'
type State = { content: string, status: Status }

// Keep pending writes alive across route changes. An id may be reused after
// deletion; only the session that started a request can consume its reply.
const sessions = new Map<ItemID, DocumentDraft>()
export const failedDrafts = createStore<ReadonlySet<ItemID>>(() => new Set())

function markFailed(id: ItemID, failed: boolean) {
  const ids = new Set(failedDrafts.getState())
  if (failed) ids.add(id)
  else ids.delete(id)
  failedDrafts.setState(ids, true)
}

export class DocumentDraft {
  readonly store = createStore<State>(() => ({ status: 'loading', content: '' }))
  private saved?: ItemText
  private timer?: ReturnType<typeof setTimeout>
  private readonly editors = new Set<symbol>()
  private loading = false
  private writing = false
  private composing: symbol | null = null
  private readonly defaultEditor = Symbol()

  constructor(readonly id: ItemID) {}

  attach(editor = Symbol()) {
    this.editors.add(editor)
    sessions.set(this.id, this)
    if (!this.saved && !this.loading) void this.load()
    return () => {
      this.editors.delete(editor)
      if (this.composing === editor || !this.editors.size) this.composing = null
      if (this.store.getState().status === 'dirty') void this.flush()
      if (!this.editors.size && !this.pending) this.dispose()
    }
  }

  get pending() {
    return this.writing || (this.saved !== undefined && this.saved.content !== this.store.getState().content)
  }

  dispose() {
    clearTimeout(this.timer)
    if (sessions.get(this.id) !== this) return
    sessions.delete(this.id)
    if (failedDrafts.getState().has(this.id)) markFailed(this.id, false)
  }

  async load() {
    if (this.loading) return
    this.loading = true
    const previous = this.store.getState().status
    this.store.setState({ status: 'loading' })
    try {
      const saved = await requestAction('getItemText', { item_id: this.id })
      if (sessions.get(this.id) !== this) return
      this.saved = saved
      this.store.setState({ content: saved.content, status: 'saved' })
      markFailed(this.id, false)
      if (!this.editors.size) this.dispose()
    } catch {
      this.store.setState({ status: this.saved ? previous : 'load-error' })
    } finally {
      this.loading = false
    }
  }

  setComposing(value: boolean, editor = this.defaultEditor) {
    if (!value && this.composing !== editor) return
    this.composing = value ? editor : null
    if (!value) this.edit(this.store.getState().content)
  }

  edit(content: string) {
    clearTimeout(this.timer)
    if (this.store.getState().status === 'conflict') {
      this.store.setState({ content })
      return
    }
    if (!this.writing && this.saved?.content === content) {
      this.store.setState({ content, status: 'saved' })
      markFailed(this.id, false)
      return
    }
    this.store.setState({ content, status: 'dirty' })
    if (!this.composing) this.timer = setTimeout(() => void this.flush(), 500)
  }

  async flush() {
    clearTimeout(this.timer)
    if (!this.saved || this.writing || this.composing || !this.pending || sessions.get(this.id) !== this) return
    const { content, status } = this.store.getState()
    if (status === 'conflict' || status === 'loading') return
    this.writing = true
    this.store.setState({ status: 'saving' })
    try {
      const { revision } = await requestAction('updateItemText', {
        item_id: this.id, revision: this.saved.revision, content,
      })
      if (sessions.get(this.id) !== this) return
      this.saved = { revision, content }
      markFailed(this.id, false)
    } catch (error) {
      if (sessions.get(this.id) !== this) return
      const conflict = isAxiosError(error) && error.response?.status === 409
      this.store.setState({ status: conflict ? 'conflict' : 'failed' })
      markFailed(this.id, true)
      return
    } finally {
      this.writing = false
    }
    if (this.pending) {
      // Another input or a route change during the request must use its new revision.
      if (!this.composing) await this.flush()
      return
    }
    this.store.setState({ status: 'saved' })
    if (!this.editors.size) this.dispose()
  }
}

export function getDraft(id: ItemID) {
  const existing = sessions.get(id)
  if (existing) return existing
  const draft = new DocumentDraft(id)
  sessions.set(id, draft)
  return draft
}

// Textarea selections use UTF-16 offsets. Keep both endpoints on the same
// surviving text when a sibling editor changes the shared value.
export function mapSelection(before: string, after: string, start: number, end: number) {
  let left = 0
  while (left < before.length && before[left] === after[left]) left++
  let right = before.length
  const delta = after.length - before.length
  while (right > left && right + delta > left && before[right - 1] === after[right + delta - 1]) right--
  function map(offset: number) {
    if (offset <= left) return offset
    return Math.max(offset, right) + delta
  }
  return [map(start), map(end)] as const
}

export function discardDeleted(ids: readonly ItemID[]) {
  for (const id of ids) sessions.get(id)?.dispose()
}

export function protectPendingDrafts(event: BeforeUnloadEvent) {
  for (const draft of sessions.values()) {
    if (!draft.pending) continue
    void draft.flush()
    event.preventDefault()
    event.returnValue = true
  }
}
