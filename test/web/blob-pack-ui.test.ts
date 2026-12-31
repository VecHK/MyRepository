import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test, vi } from 'vitest'

import BlobCleanView from '../../src/web/views/BlobClean/index'
import VerifyPanel from '../../src/web/views/BlobClean/VerifyPanel'
import BlobManagement from '../../src/web/views/Home/BlobManagement'
import {
  candidateLocation,
  candidateRowKey,
  candidateSizeNote,
  cleanConfirmMessage,
  displayBlobId,
  historySummary,
  PACK_CHECK_KINDS,
  packCheckErrorText,
  packCheckKindLabel,
  policyConfirmMessage,
  selectionSummary,
  shortId,
  type PackCheck,
} from '../../src/web/views/BlobClean/presentation'
import { taskStatusText, useBlobGc, type GcStatus } from '../../src/web/views/Home/blob-gc'

vi.mock('../../src/web/views/Home/blob-gc', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/web/views/Home/blob-gc')>()
  return { ...actual, useBlobGc: vi.fn() }
})

const blob = '$blob_' + 'a'.repeat(64)
const raw_blob = 'a'.repeat(64)
const pack_id = '12345678-1234-4abc-9def-123456789abc'

function makeStatus(patch: Partial<GcStatus> = {}): GcStatus {
  return {
    scan: 'scan-1',
    scanned_at: 1_700_000_000_000,
    error: null,
    ready: true,
    policy: { auto_cleanup_days: null, policy_changed_at: null },
    configurable: true,
    task: null,
    progress: 0,
    registered: 3,
    registered_bytes: 2048,
    files: 4,
    bytes: 4096,
    unused: 2,
    unused_bytes: 2048,
    issues: 0,
    latest: null,
    pack_check: { checked_at: null, packs: 0, files: 0, bytes: 0, issues: 0, error: null, report: [] },
    purposes: ['source', 'thumbnail'],
    ...patch,
  }
}

function makeCheck(patch: Partial<PackCheck> = {}): PackCheck {
  return { checked_at: null, packs: 0, files: 0, bytes: 0, issues: 0, error: null, report: [], ...patch }
}

function renderVerify(check: PackCheck) {
  return renderToStaticMarkup(createElement(VerifyPanel, { check, inspect: () => {} }))
}

beforeEach(() => {
  vi.mocked(useBlobGc).mockReset()
})

test('task status text covers verify and formats its progress as bytes', () => {
  expect(taskStatusText('verify', 1536)).toBe('深度校验 · 1.5 KiB')
  expect(taskStatusText('scan', 12)).toBe('扫描文件 · 12')
  expect(taskStatusText('rebuild', 3)).toBe('重建引用索引 · 3')
  expect(taskStatusText('clean', 4)).toBe('清理文件 · 4')
})

test('home card shows verify byte progress and describes Pack space as reusable', () => {
  vi.mocked(useBlobGc).mockReturnValue(makeStatus({ task: 'verify', progress: 1536 }))
  const html = renderToStaticMarkup(createElement(BlobManagement, { onOpen: () => {} }))
  expect(html).toContain('深度校验 · 1.5 KiB')
  expect(html).toContain('可回收 2 KiB')
  expect(html).toContain('Pack 空间仅复用，不自动删除整包')
  expect(html).not.toContain('可释放')
})

test('maintenance toolbar exposes verify action, byte progress and the stored pack-check error', () => {
  // MenuSelect uses useLayoutEffect, which React warns about during server rendering.
  const error_spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const verify_button_pattern = /<button[^>]*title="完整读取含存活记录的 Pack 文件与旧独立文件（含缺失检查）；只读校验，不修复也不删除"[^>]*>深度校验<\/button>/
  try {
    vi.mocked(useBlobGc).mockReturnValue(makeStatus())
    const idle = renderToStaticMarkup(createElement(BlobCleanView, { onOpenReference: () => {} }))
    const idle_button = idle.match(verify_button_pattern)?.[0] ?? ''
    expect(idle_button).toContain('class="app-button"')
    expect(idle_button).not.toContain('0 6px 8px -8px')
    expect(idle_button).not.toContain('disabled=""')

    vi.mocked(useBlobGc).mockReturnValue(makeStatus({ task: 'verify', progress: 1536 }))
    const running = renderToStaticMarkup(createElement(BlobCleanView, { onOpenReference: () => {} }))
    expect(running).toContain('深度校验 · 1.5 KiB')
    const running_button = running.match(verify_button_pattern)?.[0] ?? ''
    expect(running_button).toContain('class="app-button"')
    expect(running_button).toContain('disabled=""')

    vi.mocked(useBlobGc).mockReturnValue(makeStatus({
      pack_check: { checked_at: 1_700_000_000_000, packs: 1, files: 2, bytes: 1024, issues: 0, error: '读取失败', report: [] },
    }))
    const failed = renderToStaticMarkup(createElement(BlobCleanView, { onOpenReference: () => {} }))
    expect(failed).toContain('深度校验失败：读取失败')
  } finally {
    error_spy.mockRestore()
  }
})

test('candidate row keys are unique per physical location', () => {
  const loose = { kind: 'loose', pack_id: null, location_id: null, purpose: 'source', blob_id: blob }
  const first = { kind: 'pack', pack_id, location_id: 1, purpose: 'source', blob_id: blob }
  const second = { kind: 'pack', pack_id, location_id: 2, purpose: 'source', blob_id: blob }
  const pack_file = { kind: 'pack-file', pack_id, location_id: null, purpose: 'source', blob_id: null }
  const keys = [candidateRowKey(loose), candidateRowKey(first), candidateRowKey(second), candidateRowKey(pack_file)]
  expect(keys).toEqual([
    `loose:source:${blob}`,
    `pack:${pack_id}:1:${blob}`,
    `pack:${pack_id}:2:${blob}`,
    `pack-file:${pack_id}`,
  ])
  expect(new Set(keys).size).toBe(4)
  expect(candidateRowKey(first)).toBe(keys[1])
})

test('Pack rows expose a short Pack id and separate payload from Pack record length', () => {
  expect(candidateLocation({ kind: 'loose', pack_id: null })).toEqual({ text: '旧文件', title: null, pack: false })
  expect(candidateLocation({ kind: 'pack', pack_id })).toEqual({ text: `Pack ${shortId(pack_id)}`, title: pack_id, pack: true })
  expect(candidateLocation({ kind: 'pack', pack_id: null })).toEqual({ text: 'Pack', title: null, pack: true })
  expect(candidateLocation({ kind: 'pack-file', pack_id })).toEqual({
    text: `Pack 文件 ${shortId(pack_id)}`, title: pack_id, pack: true,
  })
  expect(candidateSizeNote({ kind: 'loose', record_length: null })).toBeNull()
  expect(candidateSizeNote({ kind: 'pack', record_length: null })).toBe('payload')
  expect(candidateSizeNote({ kind: 'pack', record_length: 1088 })).toBe('payload · Pack 记录（含头）1.06 KiB')
  expect(candidateSizeNote({ kind: 'pack-file', record_length: null })).toBeNull()
})

test('cleanup copy explains Pack semantics without promising immediate release', () => {
  const confirm = cleanConfirmMessage(2, 2048)
  expect(confirm).toContain('可回收 2 KiB')
  expect(confirm).toContain('旧独立文件清理才会直接释放磁盘空间')
  expect(confirm).toContain('Pack 文件不会缩小')
  expect(confirm).toContain('空 Pack 不会自动删除')
  expect(confirm).not.toContain('预计释放')
  expect(confirm).not.toContain('立即释放')

  const selected = selectionSummary(2, 2048)
  expect(selected).toBe('已选 2 项 · 可回收 2 KiB（Pack 记录仅变为可重用空间，Pack 不缩小、空 Pack 不自动删除）')
  expect(selected).not.toContain('预计释放')

  expect(policyConfirmMessage(7)).toContain('Pack 文件不会缩小、空 Pack 不会自动删除')
  expect(historySummary({ mode: 'manual', removed: 2, skipped: 0, failed: 1, bytes: 2048 }))
    .toBe('手动清理 · 清理 2 项 · 跳过 0 · 失败 1 · 可回收 2 KiB')
})

test('pack check issue kinds have Chinese labels and errors keep the server message', () => {
  for (const kind of Object.keys(PACK_CHECK_KINDS) as Array<keyof typeof PACK_CHECK_KINDS>) {
    expect(packCheckKindLabel(kind)).toBe(PACK_CHECK_KINDS[kind])
  }
  expect(packCheckKindLabel('loose')).toBe('旧独立文件')
  expect(packCheckKindLabel('mystery')).toBe('mystery')
  expect(packCheckErrorText('磁盘读取失败')).toBe('深度校验失败：磁盘读取失败')
  expect(displayBlobId(raw_blob)).toBe(blob)
})

test('verify panel shows every summary field and only passes after a clean completed check', () => {
  const never = renderVerify(makeCheck())
  expect(never).toContain('尚未校验')
  expect(never).toContain('Pack 0 个')
  expect(never).toContain('已打开文件 0 个')
  expect(never).toContain('读取字节 0 B')
  expect(never).toContain('问题 0 个')
  expect(never).not.toContain('校验通过')

  const checked_at = 1_700_000_000_000
  const passed = renderVerify(makeCheck({ checked_at, packs: 2, files: 5, bytes: 2048, issues: 0 }))
  expect(passed).toContain(new Date(checked_at).toLocaleString('zh-CN', { hour12: false }))
  expect(passed).toContain('Pack 2 个')
  expect(passed).toContain('已打开文件 5 个')
  expect(passed).toContain('读取字节 2 KiB')
  expect(passed).toContain('问题 0 个')
  expect(passed).toContain('校验通过')
  expect(passed).toContain('整文件顺序读取')
  expect(passed).not.toContain('role="alert"')
})

test('verify panel shows the error even when the report is empty', () => {
  const html = renderVerify(makeCheck({ checked_at: 1_700_000_000_000, error: '磁盘读取失败', report: [] }))
  expect(html).toContain('深度校验失败：磁盘读取失败')
  expect(html).toContain('读取字节 0 B')
  expect(html).not.toContain('校验通过')
  expect(html).not.toContain('<table')
})

test('verify panel lists issues with Chinese kinds, Blob references and Pack or path locations', () => {
  const report: PackCheck['report'] = [
    { kind: 'content', pack_id, blob_id: raw_blob, path: '/packs/pack-1.pack', message: 'payload 的 SHA-256 与 Blob ID 不一致' },
    { kind: 'loose', blob_id: 'b'.repeat(64), path: '/blobs/bb/cc/bbb', message: '文件的 SHA-256 与 Blob ID 不一致' },
    { kind: 'pack', pack_id, message: 'Pack 布局不连续、越界或未覆盖完整文件' },
  ]
  const html = renderVerify(makeCheck({ checked_at: 1_700_000_000_000, packs: 1, files: 2, bytes: 4096, issues: 3, report }))
  expect(html).toContain('内容校验')
  expect(html).toContain('旧独立文件')
  expect(html).toContain('Pack 结构')
  expect(html).toContain(shortId(blob))
  expect(html).toContain(`title="${blob}"`)
  expect(html).toContain(pack_id)
  expect(html).toContain('/packs/pack-1.pack')
  expect(html).toContain('/blobs/bb/cc/bbb')
  expect(html).toContain('payload 的 SHA-256 与 Blob ID 不一致')
  expect(html).toContain('Pack 布局不连续、越界或未覆盖完整文件')
  expect(html).not.toContain('校验通过')
})

test('verify panel notes when the issue report is truncated', () => {
  const report: PackCheck['report'] = Array.from({ length: 2 }, (_, index) => ({
    kind: 'loose', blob_id: String(index).repeat(64), message: '读取失败',
  }))
  const html = renderVerify(makeCheck({ checked_at: 1_700_000_000_000, issues: 5, report }))
  expect(html).toContain('共 5 个问题，仅展示前 2 条。')
})
