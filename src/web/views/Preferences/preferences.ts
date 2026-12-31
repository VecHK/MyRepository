import type { ActionRouteTable } from 'server/api'
import { requestAction } from '../../api/action'
import {
  DEFAULT_PACK_THRESHOLD_MIB,
  PACK_THRESHOLD_OPTIONS_MIB,
  isPackThresholdMiB,
  type PackThresholdMiB,
} from '../../../shared/blob-pack'

export type PreferencesData = ReturnType<ActionRouteTable['getPreferences']>

export type SaveThresholdResult = {
  threshold_mib: PackThresholdMiB
  preferences: PreferencesData | null
}

export const PACK_PURPOSE_LABELS: Readonly<Record<string, string>> = {
  source: '原文件',
  thumbnail: '缩略图',
  derived: '派生图',
}

export function purposeLabel(purpose: string): string {
  return PACK_PURPOSE_LABELS[purpose] ?? purpose
}

export function formatPackFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—'
  }
  const mib = bytes / (1024 * 1024)
  const text = Number.isInteger(mib)
    ? mib.toLocaleString('zh-CN')
    : mib.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  return `${text} MiB`
}

/** Server options are filtered down to the five values the backend accepts. */
export function resolveThresholdOptions(
  server_options: readonly number[] | null | undefined,
): PackThresholdMiB[] {
  if (server_options === null || server_options === undefined) {
    return [...PACK_THRESHOLD_OPTIONS_MIB]
  }
  const advertised = new Set(server_options)
  const options = PACK_THRESHOLD_OPTIONS_MIB.filter(option => advertised.has(option))
  return options.length > 0 ? options : [...PACK_THRESHOLD_OPTIONS_MIB]
}

export function resolveThreshold(
  value: number | null | undefined,
  options: readonly PackThresholdMiB[] = PACK_THRESHOLD_OPTIONS_MIB,
): PackThresholdMiB {
  if (isPackThresholdMiB(value) && options.includes(value)) {
    return value
  }
  return options.find(option => option === DEFAULT_PACK_THRESHOLD_MIB)
    ?? options[options.length - 1]
    ?? DEFAULT_PACK_THRESHOLD_MIB
}

export async function loadPreferences(): Promise<PreferencesData> {
  return requestAction('getPreferences')
}

export async function savePackThreshold(
  threshold_mib: PackThresholdMiB,
): Promise<PackThresholdMiB> {
  const result = await requestAction('setBlobPackThreshold', { threshold_mib })
  return result.blob_pack_threshold_mib
}

export async function savePackThresholdAndRefresh(
  threshold_mib: PackThresholdMiB,
): Promise<SaveThresholdResult> {
  const saved = await savePackThreshold(threshold_mib)
  let preferences: PreferencesData | null = null
  try {
    preferences = await loadPreferences()
  } catch (error) {
    console.warn('刷新偏好设置失败', error)
  }
  if (preferences === null) {
    return { threshold_mib: saved, preferences: null }
  }
  const options = resolveThresholdOptions(preferences.blob_pack_threshold_options_mib)
  return {
    threshold_mib: resolveThreshold(preferences.blob_pack_threshold_mib, options),
    preferences,
  }
}
