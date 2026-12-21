import { create } from 'zustand'

import type { Item } from '../../../../shared/item'

import type { MenuPoint } from '../types'
import {
  DEFAULT_TAR_DOWNLOAD_CONCURRENCY,
  start_download_item_as_tar,
  type TarDownloadProgress,
  type TarDownloadTask,
} from './download'

export type TarDownloadSession = {
  id: number
  item: Item
  point: MenuPoint
  progress: TarDownloadProgress
  concurrency: number
  status: 'running' | 'done' | 'error'
  error_message: string | null
}

type TarDownloadStore = {
  sessions: TarDownloadSession[]
  start: (item: Item, point: MenuPoint) => number | null
  cancel: (session_id: number) => void
  set_concurrency: (session_id: number, concurrency: number) => void
}

const COMPLETE_CLOSE_DELAY_MS = 900

let next_session_id = 1
const tasks = new Map<number, TarDownloadTask>()
const completion_timers = new Map<number, number>()

function update_session(
  session_id: number,
  update: (session: TarDownloadSession) => TarDownloadSession,
) {
  useTarDownloadStore.setState(state => {
    const index = state.sessions.findIndex(session => session.id === session_id)
    if (index < 0) {
      return state
    }
    const current = state.sessions[index]
    const next = update(current)
    if (next === current) {
      return state
    }
    const sessions = state.sessions.slice()
    sessions[index] = next
    return { sessions }
  })
}

function remove_session(session_id: number) {
  const timer = completion_timers.get(session_id)
  if (timer !== undefined) {
    window.clearTimeout(timer)
    completion_timers.delete(session_id)
  }
  tasks.delete(session_id)
  useTarDownloadStore.setState(state => ({
    sessions: state.sessions.filter(session => session.id !== session_id),
  }))
}

export const useTarDownloadStore = create<TarDownloadStore>((set, get) => ({
  sessions: [],

  start(item, point) {
    const existing = get().sessions.find(session => session.item.id === item.id)
    if (existing !== undefined) {
      return existing.id
    }

    const session_id = next_session_id
    next_session_id += 1
    const session: TarDownloadSession = {
      id: session_id,
      item,
      point,
      progress: { phase: 'collecting', completed: 0, total: 0 },
      concurrency: DEFAULT_TAR_DOWNLOAD_CONCURRENCY,
      status: 'running',
      error_message: null,
    }
    set(state => ({ sessions: [...state.sessions, session] }))

    const task = start_download_item_as_tar(item, {
      concurrency: session.concurrency,
      on_progress: progress => {
        update_session(session_id, current => (
          current.status === 'running' ? { ...current, progress } : current
        ))
      },
    })
    if (task === null) {
      update_session(session_id, current => ({
        ...current,
        status: 'error',
        error_message: '这个 item 正在导出',
      }))
      return session_id
    }

    tasks.set(session_id, task)
    void task.promise.then(
      () => {
        if (tasks.get(session_id) !== task) {
          return
        }
        update_session(session_id, current => (
          current.status === 'running'
            ? {
              ...current,
              status: 'done',
              progress: { ...current.progress, phase: 'done' },
            }
            : current
        ))
        const timer = window.setTimeout(() => {
          completion_timers.delete(session_id)
          remove_session(session_id)
        }, COMPLETE_CLOSE_DELAY_MS)
        completion_timers.set(session_id, timer)
      },
      error => {
        if (tasks.get(session_id) !== task) {
          return
        }
        update_session(session_id, current => (
          current.status === 'running'
            ? {
              ...current,
              status: 'error',
              error_message: error instanceof Error ? error.message : '导出失败',
            }
            : current
        ))
      },
    )

    return session_id
  },

  cancel(session_id) {
    const task = tasks.get(session_id)
    tasks.delete(session_id)
    task?.cancel()
    remove_session(session_id)
  },

  set_concurrency(session_id, concurrency) {
    update_session(session_id, current => (
      current.status === 'running' ? { ...current, concurrency } : current
    ))
    const task = tasks.get(session_id)
    if (task !== undefined) {
      task.set_concurrency(concurrency)
    }
  },
}))
