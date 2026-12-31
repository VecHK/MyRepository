import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, test, vi, type Mock } from 'vitest'

import { requestAction } from '../../src/web/api/action'
import PreferencesView, {
  PreferencesPanel,
  type PreferencesPanelProps,
} from '../../src/web/views/Preferences'
import {
  PACK_PURPOSE_LABELS,
  formatPackFileSize,
  loadPreferences,
  purposeLabel,
  resolveThreshold,
  resolveThresholdOptions,
  savePackThreshold,
  savePackThresholdAndRefresh,
  type PreferencesData,
} from '../../src/web/views/Preferences/preferences'
import { SidebarPreferencesEntry } from '../../src/web/views/sidebar'

vi.mock('../../src/web/api/action', () => ({
  requestAction: vi.fn(),
}))

const mocked_request = requestAction as unknown as Mock

const base_data: PreferencesData = {
  blob_pack_threshold_mib: 64,
  blob_pack_threshold_options_mib: [16, 32, 64, 128, 256],
  blob_pack_file_bytes: 512 * 1024 * 1024,
  blob_pack_purposes: ['source', 'thumbnail', 'custom-purpose'],
}

afterEach(() => {
  mocked_request.mockReset()
})

function markup(element: Parameters<typeof renderToStaticMarkup>[0]) {
  return renderToStaticMarkup(element).replace(/<!-- -->/g, '')
}

function render_panel(overrides: Partial<PreferencesPanelProps> = {}) {
  return markup(createElement(PreferencesPanel, {
    data: base_data,
    selected: 64,
    saving: false,
    saved: false,
    saved_threshold: null,
    onSelect: () => {},
    onSave: () => {},
    ...overrides,
  }))
}

test('renders the preferences title and the fixed read-only pack size', () => {
  const view_html = markup(createElement(PreferencesView))
  expect(view_html).toContain('<h1>偏好设置</h1>')
  expect(view_html).toContain('正在读取偏好设置')

  const html = render_panel()
  expect(html).toContain('Pack 存储')
  expect(html).toContain('Pack 文件大小')
  expect(html).toContain('单个 Blob 大小上限')
  expect(html).toContain('固定为 512 MiB，不可修改。')

  const size_input = html.match(/<input[^>]*id="preferences-pack-file-size"[^>]*>/)?.[0] ?? ''
  expect(size_input).toContain('value="512 MiB"')
  expect(size_input).toMatch(/\breadonly\b/i)
  expect(size_input).toContain('aria-readonly="true"')
})

test('offers only the five supported threshold values and selects the current one', () => {
  const html = render_panel({ selected: 64 })
  const select_match = html.match(
    /<select[^>]*id="preferences-blob-threshold"[^>]*>([\s\S]*?)<\/select>/,
  )
  expect(select_match).not.toBeNull()
  const select = select_match![1]
  const values = [...select.matchAll(/<option[^>]*value="(\d+)"/g)]
    .map(match => Number(match[1]))
  expect(values).toEqual([16, 32, 64, 128, 256])
  expect(select).toMatch(/<option[^>]*value="64"[^>]*selected=""/)
  expect(html).toContain('保存')
})

test('shows pack purposes as read-only and explains YAML and existing data behavior', () => {
  const html = render_panel()
  expect(html.match(/preferences-readonly-badge/g)).toHaveLength(2)
  expect(html).toContain('启用 Pack 的用途')
  expect(html).toContain('只读')
  expect(html).toContain('data-purpose="source"')
  expect(html).toContain('data-purpose="thumbnail"')
  expect(html).toContain('data-purpose="custom-purpose"')
  expect(html).toContain('原文件')
  expect(html).toContain('缩略图')
  expect(html).toContain('blob_pack.purposes')
  expect(html).toContain('修改 YAML 后重启服务生效')
  expect(html).toContain('只影响之后新增的物理副本')
  expect(html).toContain('已有副本直接复用')
  expect(html).toContain('不迁移已有数据')
  expect(html).toContain('修改后需要重启服务生效')

  const empty = render_panel({ data: { ...base_data, blob_pack_purposes: [] } })
  expect(empty).toContain('当前未启用任何用途')
})

test('shows saved feedback with the saved threshold', () => {
  const html = render_panel({ selected: 128, saved: true, saved_threshold: 128 })
  expect(html).toContain('role="status"')
  expect(html).toContain('已保存：单个 Blob 大小上限为 128 MiB')
})

test('formats pack file sizes and labels known purposes', () => {
  expect(formatPackFileSize(512 * 1024 * 1024)).toBe('512 MiB')
  expect(formatPackFileSize(1024 * 1024)).toBe('1 MiB')
  expect(formatPackFileSize(1.5 * 1024 * 1024)).toBe('1.5 MiB')
  expect(formatPackFileSize(-1)).toBe('—')
  expect(purposeLabel('source')).toBe('原文件')
  expect(purposeLabel('thumbnail')).toBe('缩略图')
  expect(purposeLabel('derived')).toBe('派生图')
  expect(purposeLabel('custom-purpose')).toBe('custom-purpose')
  expect(PACK_PURPOSE_LABELS.source).toBe('原文件')
})

test('threshold helpers stay limited to the five supported values', () => {
  expect(resolveThresholdOptions(undefined)).toEqual([16, 32, 64, 128, 256])
  expect(resolveThresholdOptions([])).toEqual([16, 32, 64, 128, 256])
  expect(resolveThresholdOptions([256, 8, 64, 512])).toEqual([64, 256])
  expect(resolveThreshold(32, [16, 32, 64, 128, 256])).toBe(32)
  expect(resolveThreshold(48, [16, 32, 64, 128, 256])).toBe(256)
  expect(resolveThreshold(48, [16, 64])).toBe(64)
  expect(resolveThreshold(64, [16, 64])).toBe(64)
  expect(resolveThreshold(undefined, [16, 64])).toBe(64)
})

test('sidebar entry marks the active preferences page', () => {
  const active = markup(createElement(SidebarPreferencesEntry, {
    active: true,
    onSelect: () => {},
  }))
  expect(active).toContain('偏好设置')
  expect(active).toContain('aria-current="page"')
  expect(active).toContain('active')

  const inactive = markup(createElement(SidebarPreferencesEntry, {
    active: false,
    onSelect: () => {},
  }))
  expect(inactive).toContain('偏好设置')
  expect(inactive).not.toContain('aria-current')
})

describe('preferences actions', () => {
  test('loads preferences and saves the selected threshold', async () => {
    mocked_request.mockResolvedValueOnce(base_data)
    await expect(loadPreferences()).resolves.toEqual(base_data)
    expect(mocked_request).toHaveBeenCalledWith('getPreferences')

    mocked_request.mockResolvedValueOnce({ blob_pack_threshold_mib: 32 })
    await expect(savePackThreshold(32)).resolves.toBe(32)
    expect(mocked_request).toHaveBeenLastCalledWith('setBlobPackThreshold', {
      threshold_mib: 32,
    })
  })

  test('saving refreshes preferences and reports the refreshed threshold', async () => {
    const refreshed: PreferencesData = { ...base_data, blob_pack_threshold_mib: 32 }
    mocked_request
      .mockResolvedValueOnce({ blob_pack_threshold_mib: 32 })
      .mockResolvedValueOnce(refreshed)

    await expect(savePackThresholdAndRefresh(32)).resolves.toEqual({
      threshold_mib: 32,
      preferences: refreshed,
    })
    expect(mocked_request.mock.calls).toEqual([
      ['setBlobPackThreshold', { threshold_mib: 32 }],
      ['getPreferences'],
    ])
  })

  test('saving still succeeds when refreshing preferences fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      mocked_request
        .mockResolvedValueOnce({ blob_pack_threshold_mib: 128 })
        .mockRejectedValueOnce(new Error('offline'))

      await expect(savePackThresholdAndRefresh(128)).resolves.toEqual({
        threshold_mib: 128,
        preferences: null,
      })
    } finally {
      warn.mockRestore()
    }
  })
})
