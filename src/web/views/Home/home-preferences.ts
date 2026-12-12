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

export type HomePreferences = {
  period: HomePeriod
  want_read_sort: HomeWantReadSort
}

export const HOME_PREFERENCES_STORAGE_KEY = 'home-preferences'
const HOME_PREFERENCES_VERSION = 1

export const DEFAULT_HOME_PREFERENCES: HomePreferences = {
  period: 'week',
  want_read_sort: 'update_date_desc',
}

function isHomeWantReadSort(value: unknown): value is HomeWantReadSort {
  return (
    typeof value === 'string' &&
    (HOME_WANT_READ_SORTS as ReadonlyArray<string>).includes(value)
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
    return {
      period: isHomePeriod(period) ? period : DEFAULT_HOME_PREFERENCES.period,
      want_read_sort: isHomeWantReadSort(sort)
        ? sort
        : DEFAULT_HOME_PREFERENCES.want_read_sort,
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
