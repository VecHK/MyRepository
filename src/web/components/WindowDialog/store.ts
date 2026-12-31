import { create } from 'zustand'

export type AppConfirmTone = 'primary' | 'danger'

export type AppAlertOptions = {
  title?: string
  confirmLabel?: string
}

export type AppConfirmOptions = {
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: AppConfirmTone
}

export type AppPromptOptions = {
  title?: string
  defaultValue?: string
  placeholder?: string
  confirmLabel?: string
  cancelLabel?: string
}

export type WindowDialogEntry =
  | {
    id: number
    kind: 'alert'
    title: string
    message: string
    confirmLabel: string
    resolve: () => void
  }
  | {
    id: number
    kind: 'confirm'
    title: string
    message: string
    confirmLabel: string
    cancelLabel: string
    tone: AppConfirmTone
    resolve: (confirmed: boolean) => void
  }
  | {
    id: number
    kind: 'prompt'
    title: string
    message: string
    defaultValue: string
    placeholder: string
    confirmLabel: string
    cancelLabel: string
    resolve: (value: string | null) => void
  }

type WindowDialogStore = {
  queue: WindowDialogEntry[]
  enqueue: (entry: WindowDialogEntry) => void
  confirmCurrent: (inputValue?: string) => void
  cancelCurrent: () => void
  resetForTests: () => void
}

export const WINDOW_DIALOG_VIEWPORT_MARGIN_PX = 8

export function clampDialogPosition(
  rect: { width: number; height: number },
  viewport: { width: number; height: number },
  left: number,
  top: number,
  margin: number = WINDOW_DIALOG_VIEWPORT_MARGIN_PX,
): { left: number; top: number } {
  const max_left = Math.max(margin, viewport.width - margin - rect.width)
  const max_top = Math.max(margin, viewport.height - margin - rect.height)
  return {
    left: Math.min(Math.max(margin, left), max_left),
    top: Math.min(Math.max(margin, top), max_top),
  }
}

let next_dialog_id = 1

export const useWindowDialogStore = create<WindowDialogStore>((set, get) => ({
  queue: [],

  enqueue(entry) {
    set(state => ({ queue: [...state.queue, entry] }))
  },

  confirmCurrent(inputValue) {
    const current = get().queue[0]
    if (current === undefined) {
      return
    }
    set(state => ({ queue: state.queue.slice(1) }))
    if (current.kind === 'alert') {
      current.resolve()
      return
    }
    if (current.kind === 'confirm') {
      current.resolve(true)
      return
    }
    current.resolve(inputValue ?? current.defaultValue)
  },

  cancelCurrent() {
    const current = get().queue[0]
    if (current === undefined) {
      return
    }
    set(state => ({ queue: state.queue.slice(1) }))
    if (current.kind === 'alert') {
      current.resolve()
      return
    }
    if (current.kind === 'confirm') {
      current.resolve(false)
      return
    }
    current.resolve(null)
  },

  resetForTests() {
    const pending = get().queue
    set({ queue: [] })
    for (const entry of pending) {
      if (entry.kind === 'alert') {
        entry.resolve()
      } else if (entry.kind === 'confirm') {
        entry.resolve(false)
      } else {
        entry.resolve(null)
      }
    }
  },
}))

export function appAlert(
  message: string,
  options?: AppAlertOptions,
): Promise<void> {
  return new Promise<void>(resolve => {
    const id = next_dialog_id++
    useWindowDialogStore.getState().enqueue({
      id,
      kind: 'alert',
      title: options?.title ?? '提示',
      message,
      confirmLabel: options?.confirmLabel ?? '确定',
      resolve,
    })
  })
}

export function appConfirm(
  message: string,
  options?: AppConfirmOptions,
): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    const id = next_dialog_id++
    useWindowDialogStore.getState().enqueue({
      id,
      kind: 'confirm',
      title: options?.title ?? '确认',
      message,
      confirmLabel: options?.confirmLabel ?? '确定',
      cancelLabel: options?.cancelLabel ?? '取消',
      tone: options?.tone ?? 'primary',
      resolve,
    })
  })
}

export function appPrompt(
  message: string,
  options?: AppPromptOptions,
): Promise<string | null> {
  return new Promise<string | null>(resolve => {
    const id = next_dialog_id++
    useWindowDialogStore.getState().enqueue({
      id,
      kind: 'prompt',
      title: options?.title ?? '输入',
      message,
      defaultValue: options?.defaultValue ?? '',
      placeholder: options?.placeholder ?? '',
      confirmLabel: options?.confirmLabel ?? '确定',
      cancelLabel: options?.cancelLabel ?? '取消',
      resolve,
    })
  })
}
