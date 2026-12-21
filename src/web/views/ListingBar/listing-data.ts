import type { ItemIndexedField } from '../../../shared/filter'
import type { ClientFilterRule, ClientFilterValueTable } from './useFilterOption'

export type ListingData = {
  desc: boolean
  sort_by: ItemIndexedField
  value_table: ClientFilterValueTable
  client_filter_rules: ClientFilterRule[]
}

export const LISTING_STORAGE_KEY = 'listing'
export const LISTING_DATA_VERSION = 2

export const DEFAULT_LISTING_DATA: ListingData = Object.freeze({
  desc: true,
  sort_by: 'id',
  value_table: {},
  client_filter_rules: [],
})

type ListingDataInStorage = {
  version: number
  data: ListingData
}

const SORT_FIELDS: ReadonlyArray<ItemIndexedField> = [
  'id',
  'release_date',
  'update_date',
  'create_date',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseListingData(value: unknown): ListingData | null {
  if (
    !isRecord(value) ||
    typeof value.desc !== 'boolean' ||
    typeof value.sort_by !== 'string' ||
    !SORT_FIELDS.includes(value.sort_by as ItemIndexedField) ||
    !isRecord(value.value_table) ||
    !Array.isArray(value.client_filter_rules)
  ) {
    return null
  }

  return {
    desc: value.desc,
    sort_by: value.sort_by as ItemIndexedField,
    value_table: value.value_table as ClientFilterValueTable,
    client_filter_rules: value.client_filter_rules as ClientFilterRule[],
  }
}

function cloneDefault(): ListingData {
  return {
    ...DEFAULT_LISTING_DATA,
    value_table: {},
    client_filter_rules: [],
  }
}

export function parseListingPreference(raw: string | null): ListingData {
  if (raw === null) {
    return cloneDefault()
  }

  try {
    const value = JSON.parse(raw) as unknown
    if (
      !isRecord(value) ||
      value.version !== LISTING_DATA_VERSION
    ) {
      return cloneDefault()
    }
    return parseListingData(value.data) ?? cloneDefault()
  } catch {
    return cloneDefault()
  }
}

export function getListingPreference(): ListingData {
  try {
    return parseListingPreference(localStorage.getItem(LISTING_STORAGE_KEY))
  } catch {
    return cloneDefault()
  }
}

export function saveListingPreference(listing_data: ListingData): void {
  const storage_data: ListingDataInStorage = {
    version: LISTING_DATA_VERSION,
    data: listing_data,
  }
  try {
    localStorage.setItem(
      LISTING_STORAGE_KEY,
      JSON.stringify(storage_data),
    )
  } catch {
    // localStorage 不可用时只保留本次会话状态
  }
}

export function parseListingAttribute(value: unknown): ListingData {
  let parsed = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value) as unknown
    } catch {
      return cloneDefault()
    }
  }
  return parseListingData(parsed) ?? cloneDefault()
}

export function serializeListingAttribute(listing_data: ListingData): string {
  return JSON.stringify(listing_data)
}
