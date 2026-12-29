import {
  HOME_PERIODS,
  isHomePeriod,
  type HomePeriod,
} from './home-date-range'

export const HOME_WANT_READ_SORTS = [
  'update_date_desc',
  'release_date_desc',
  'release_date_asc',
  'create_date_desc',
] as const
export type HomeWantReadSort = typeof HOME_WANT_READ_SORTS[number]

export const HOME_WANT_READ_LEVELS = [10, 20, 30, 40, 50, 60] as const
export type HomeWantReadLevel = typeof HOME_WANT_READ_LEVELS[number]

export const HOME_WANT_READ_VIEWS = ['front', 'spine'] as const
export type HomeWantReadView = typeof HOME_WANT_READ_VIEWS[number]

export const HOME_WANT_READ_VIEW_LABELS: Record<HomeWantReadView, string> = {
  front: '正面',
  spine: '书脊',
}

export const HOME_WANT_READ_TYPES = [
  'all',
  'manga',
  'doujinshi',
  'artistcg',
] as const
export type HomeWantReadType = typeof HOME_WANT_READ_TYPES[number]

export const HOME_WANT_READ_TYPE_LABELS: Record<HomeWantReadType, string> = {
  all: '不限',
  manga: '漫画',
  doujinshi: '同人志',
  artistcg: 'Artist CG',
}

export type HomePreferences = {
  period: HomePeriod
  want_read_sort: HomeWantReadSort
  want_read_level: HomeWantReadLevel | null
  want_read_type: HomeWantReadType
  want_read_view: HomeWantReadView
}

export const HOME_PREFERENCES_STORAGE_KEY = 'home-preferences'
const HOME_PREFERENCES_VERSION = 1

export const DEFAULT_HOME_PREFERENCES: HomePreferences = {
  period: 'week',
  want_read_sort: 'update_date_desc',
  want_read_level: null,
  want_read_type: 'all',
  want_read_view: 'front',
}

function isHomeWantReadSort(value: unknown): value is HomeWantReadSort {
  return (
    typeof value === 'string' &&
    (HOME_WANT_READ_SORTS as ReadonlyArray<string>).includes(value)
  )
}

export function isHomeWantReadLevel(value: unknown): value is HomeWantReadLevel {
  return (
    typeof value === 'number' &&
    (HOME_WANT_READ_LEVELS as ReadonlyArray<number>).includes(value)
  )
}

export function isHomeWantReadType(value: unknown): value is HomeWantReadType {
  return (
    typeof value === 'string' &&
    (HOME_WANT_READ_TYPES as ReadonlyArray<string>).includes(value)
  )
}

export function isHomeWantReadView(value: unknown): value is HomeWantReadView {
  return (
    typeof value === 'string' &&
    (HOME_WANT_READ_VIEWS as ReadonlyArray<string>).includes(value)
  )
}

export function parseHomePreferences(raw: string | null): HomePreferences {
  if (raw === null) {
    return { ...DEFAULT_HOME_PREFERENCES }
  }

  try {
    const value = JSON.parse(raw) as unknown
    if (
      typeof value !== 'object' ||
      value === null ||
      !Reflect.has(value, 'version') ||
      (value as { version: unknown }).version !== HOME_PREFERENCES_VERSION
    ) {
      return { ...DEFAULT_HOME_PREFERENCES }
    }
    const data = (value as { data?: unknown }).data
    if (typeof data !== 'object' || data === null) {
      return { ...DEFAULT_HOME_PREFERENCES }
    }
    const period = (data as { period?: unknown }).period
    const sort = (data as { want_read_sort?: unknown }).want_read_sort
    const level = (data as { want_read_level?: unknown }).want_read_level
    const type = (data as { want_read_type?: unknown }).want_read_type
    const view = (data as { want_read_view?: unknown }).want_read_view
    return {
      period: isHomePeriod(period) ? period : DEFAULT_HOME_PREFERENCES.period,
      want_read_sort: isHomeWantReadSort(sort)
        ? sort
        : DEFAULT_HOME_PREFERENCES.want_read_sort,
      want_read_level: isHomeWantReadLevel(level)
        ? level
        : DEFAULT_HOME_PREFERENCES.want_read_level,
      want_read_type: isHomeWantReadType(type)
        ? type
        : DEFAULT_HOME_PREFERENCES.want_read_type,
      want_read_view: isHomeWantReadView(view)
        ? view
        : DEFAULT_HOME_PREFERENCES.want_read_view,
    }
  } catch {
    return { ...DEFAULT_HOME_PREFERENCES }
  }
}

export function loadHomePreferences(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): HomePreferences {
  try {
    return parseHomePreferences(storage.getItem(HOME_PREFERENCES_STORAGE_KEY))
  } catch {
    return { ...DEFAULT_HOME_PREFERENCES }
  }
}

export function saveHomePreferences(
  preferences: HomePreferences,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(
      HOME_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        version: HOME_PREFERENCES_VERSION,
        data: preferences,
      }),
    )
  } catch {
    // localStorage 不可用时只保留当前会话状态
  }
}

export { HOME_PERIODS }
export type { HomePeriod }
