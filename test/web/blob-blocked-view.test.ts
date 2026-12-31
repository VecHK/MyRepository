import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

import type { BlobStorageStatus } from '../../src/shared/blob-health'
import BlobStorageBlockedView from '../../src/web/BlobStorageBlockedView'
import ServerGate from '../../src/web/ServerGate'

function make_status(): BlobStorageStatus {
  const detected_at = Date.UTC(2026, 0, 2, 3, 4, 5)
  return {
    blocked: true,
    fault: {
      kind: 'payload-hash',
      message: 'payload 的 SHA-256 与 Blob ID 不一致',
      detected_at,
      operation: 'verify',
      pack_id: '11111111-2222-4333-8444-555555555555',
      blob_id: 'a'.repeat(64),
      purpose: 'source',
      path: '/data/blobs/source/.packs/11111111-2222-4333-8444-555555555555.pack',
      cause: 'checksum mismatch',
      incident_id: 7,
    },
    active_pack_incidents: 1,
    recent_integrity_incidents: [{
      id: 7,
      detected_at,
      resolved_at: null,
      kind: 'payload-hash',
      source: 'verify',
      pack_id: '11111111-2222-4333-8444-555555555555',
      blob_id: 'a'.repeat(64),
      purpose: 'source',
      path: '/data/blobs/source/.packs/11111111-2222-4333-8444-555555555555.pack',
      message: 'payload 的 SHA-256 与 Blob ID 不一致',
      detail: '{"expected":"aaa"}',
    }],
    persistence_error: null,
  }
}

test('blocked view shows detailed fault information and the skip action', () => {
  const html = renderToStaticMarkup(createElement(BlobStorageBlockedView, {
    status: make_status(),
    skipping: false,
    error: '',
    on_skip: vi.fn(),
    on_recheck: vi.fn(),
  }))
  expect(html).toContain('Blob 存储已封锁')
  expect(html).toContain('深度校验')
  expect(html).toContain('Payload 内容校验不符')
  expect(html).toContain('11111111-2222-4333-8444-555555555555')
  expect(html).toContain(`$blob_${'a'.repeat(64)}`)
  expect(html).toContain('payload 的 SHA-256 与 Blob ID 不一致')
  expect(html).toContain('checksum mismatch')
  expect(html).toContain('最近静默损坏记录')
  expect(html).toContain('跳过本次封锁并进入')
  expect(html).toContain('再次访问仍有故障的 Pack 会立即重新封锁')
})

test('server gate withholds normal application content until the status check completes', () => {
  const html = renderToStaticMarkup(createElement(
    ServerGate,
    null,
    createElement('div', null, 'NORMAL APP CONTENT'),
  ))
  expect(html).toContain('正在检查服务状态')
  expect(html).not.toContain('NORMAL APP CONTENT')
})
