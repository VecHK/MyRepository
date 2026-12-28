import { cleanupAt, DEFAULT_BLOB_GC, GC_DAY, parseBlobGcOptions } from '../../src/shared/blob-gc'
import { deadline, selectedTotals, sizeText } from '../../src/web/views/Home/blob-gc'

test('automatic cleanup requires a supported policy and a server timestamp', () => {
  for (const raw of [undefined, {}, { auto_cleanup_days: 7 }, { auto_cleanup_days: 3, policy_changed_at: 1000 }]) {
    expect(parseBlobGcOptions(raw)).toEqual(DEFAULT_BLOB_GC)
  }
  const policy = { auto_cleanup_days: 7, policy_changed_at: 1000 } as const
  expect(cleanupAt(500, policy)).toBe(1000 + 7 * GC_DAY)
  expect(cleanupAt(2000, policy)).toBe(2000 + 7 * GC_DAY)
  expect(deadline(500, policy, 1000 + 7 * GC_DAY)).toBe('等待清理')
  expect(deadline(500, DEFAULT_BLOB_GC, 1000)).toBe('—')
})

test('selection spans pages and supports exceptions to all matching files', () => {
  const page = { total: 108, bytes: 1000 }
  const keys = new Map([['first', 30], ['last', 60]])
  expect(selectedTotals(page, { all: false, keys })).toEqual({ count: 2, bytes: 90 })
  expect(selectedTotals(page, { all: true, keys })).toEqual({ count: 106, bytes: 910 })
})

test('Blob sizes use binary units', () => {
  expect(sizeText(1023)).toBe('1,023 B')
  expect(sizeText(1024)).toBe('1 KiB')
  expect(sizeText(1024 ** 2)).toBe('1 MiB')
  expect(sizeText(1024 ** 3)).toBe('1 GiB')
  expect(sizeText(1024 ** 4)).toBe('1 TiB')
  expect(sizeText(7.34 * 1024 ** 3)).toMatch(/GiB$/)
})
