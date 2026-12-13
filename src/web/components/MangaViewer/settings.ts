import type { ReaderMode } from './types'
import {
  DEFAULT_INK_COLOR,
  DEFAULT_PAGE_BACKGROUND,
  isInkColorTheme,
  isPageBackgroundTheme,
  type InkColorTheme,
  type PageBackgroundTheme,
} from './reader-color'
import {
  DEFAULT_PAGE_TURN_EFFECT,
  isPageTurnEffect,
  type PageTurnEffect,
} from './page-turn'


export type ReaderSettings = {
  mode: ReaderMode
  single_page_mode: boolean
  page_background: PageBackgroundTheme
  ink_color: InkColorTheme
  page_turn_effect: PageTurnEffect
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
  page_background: DEFAULT_PAGE_BACKGROUND,
  ink_color: DEFAULT_INK_COLOR,
  page_turn_effect: DEFAULT_PAGE_TURN_EFFECT,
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
      page_background: isPageBackgroundTheme(value.page_background)
        ? value.page_background
        : DEFAULT_PAGE_BACKGROUND,
      ink_color: isInkColorTheme(value.ink_color)
        ? value.ink_color
        : DEFAULT_INK_COLOR,
      page_turn_effect: isPageTurnEffect(value.page_turn_effect)
        ? value.page_turn_effect
        : DEFAULT_PAGE_TURN_EFFECT,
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
        page_background: settings.page_background,
        ink_color: settings.ink_color,
        page_turn_effect: settings.page_turn_effect,
      }),
    )
  } catch {
    // localStorage 不可用时静默退回本次会话内设置
  }
}
