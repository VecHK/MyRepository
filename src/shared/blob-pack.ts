export const PACK_FILE_BYTES = 512 * 1024 * 1024
export const PACK_HEADER_BYTES = 4096
export const PACK_RECORD_HEADER_BYTES = 64

export const PACK_THRESHOLD_OPTIONS_MIB = [16, 32, 64, 128, 256] as const
export type PackThresholdMiB = typeof PACK_THRESHOLD_OPTIONS_MIB[number]
export const DEFAULT_PACK_THRESHOLD_MIB: PackThresholdMiB = 256

export function isPackThresholdMiB(value: unknown): value is PackThresholdMiB {
  return typeof value === 'number' && PACK_THRESHOLD_OPTIONS_MIB.some(option => option === value)
}
