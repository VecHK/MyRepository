import type { ReaderMode } from './types'

export type ReaderSettings = {
  mode: ReaderMode
  single_page_mode: boolean
}

export type ReaderSettingsStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const READER_SETTINGS_STORAGE_KEY = 'manga-viewer-settings'
export const READER_SETTINGS_VERSION = 1

export const DEFAULT_READER_SETTINGS: ReaderSettings = Object.freeze({
  mode: 'scroll',
  single_page_mode: false,
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseReaderSettings(raw: string | null): ReaderSettings {
  if (raw === null) {
    return { ...DEFAULT_READER_SETTINGS }
  }

  try {
    const value = JSON.parse(raw) as unknown
    if (
      !isRecord(value) ||
      value.version !== READER_SETTINGS_VERSION
    ) {
      return { ...DEFAULT_READER_SETTINGS }
    }

    return {
      mode: value.mode === 'page' ? 'page' : 'scroll',
      single_page_mode: value.single_page_mode === true,
    }
  } catch {
    return { ...DEFAULT_READER_SETTINGS }
  }
}

export function loadReaderSettings(
  storage: ReaderSettingsStorage,
): ReaderSettings {
  try {
    return parseReaderSettings(storage.getItem(READER_SETTINGS_STORAGE_KEY))
  } catch {
    return { ...DEFAULT_READER_SETTINGS }
  }
}

export function saveReaderSettings(
  storage: ReaderSettingsStorage,
  settings: ReaderSettings,
): void {
  try {
    storage.setItem(
      READER_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        version: READER_SETTINGS_VERSION,
        mode: settings.mode,
        single_page_mode: settings.single_page_mode,
      }),
    )
  } catch {
    // localStorage 不可用时静默退回本次会话内设置
  }
}
