import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { BlobStorageBlockedError } from '../../../src/server/blob-health'
import { encode_pack_header } from '../../../src/server/pack/format'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { formatBlobId } from '../../../src/shared/blob-id'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmp: string
let storage_path: string
let repo: V3Repository
let app: ReturnType<typeof createApi>

async function open_repo(): Promise<V3Repository> {
  return open_v3_repository(
    storage_path,
    test_blob_storage(storage_path),
    create_test_image_service(),
    { purposes: ['source'] },
  )
}

async function upload(text: string, purpose = 'source') {
  return repo.upload_blob({ bytes: Buffer.from(text), filename: 'pack.txt', purpose })
}

async function call_action(action: string, payload?: unknown) {
  const response = await app.request('/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, payload }),
  })
  const text = await response.text()
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) as any : text }
}

async function pack_location(blob_id: string) {
  return repo.db.prepare(`SELECT pack_id, record_offset, payload_offset, payload_length
    FROM blob_pack_entries WHERE blob_id=?`).get(blob_id) as {
    pack_id: string
    record_offset: number
    payload_offset: number
    payload_length: number
  }
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-blockade-'))
  storage_path = path.join(tmp, 'storage')
  repo = await open_repo()
  await fs.mkdir(repo.blob_store.write_root('source'), { recursive: true })
  app = createApi(repo)
})

afterEach(async () => {
  await repo.gc.stop()
  repo.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('Blob Pack fail-stop', () => {
  test('a truncated Pack blocks reads without fallback and only getStatus remains available', async () => {
    const bytes = Buffer.from('truncated-pack-read')
    const packed = await upload(bytes.toString())
    await repo.blob_store.write_bytes(
      bytes,
      { mime: 'application/octet-stream', width: null, height: null },
      'preview',
    )
    const location = await pack_location(packed.id)
    await fs.truncate(repo.blobs.pack.pack_path(location.pack_id), 100)

    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)
    const status = repo.blob_health.status()
    expect(status).toMatchObject({
      blocked: true,
      fault: {
        kind: 'pack-size',
        operation: 'read',
        pack_id: location.pack_id,
        blob_id: packed.id,
        purpose: 'source',
      },
      active_pack_incidents: 0,
    })
    expect(status.recent_integrity_incidents).toEqual([])

    const health = await call_action('getStatus')
    expect(health.status).toBe(200)
    expect(health.body).toMatchObject({
      blocked: true,
      fault: { kind: 'pack-size', pack_id: location.pack_id, blob_id: packed.id },
    })
    expect(health.body.fault.path).toContain('.packs')

    for (const action_name of ['getServerStatus', 'getQuickTags', 'getItem']) {
      const blocked = await call_action(action_name, action_name === 'getItem' ? { item_id: 1 } : undefined)
      expect(blocked.status, action_name).toBe(503)
      expect(blocked.body.code).toBe('blob_storage_blocked')
    }
    const blob_response = await app.request(`/blobs/${encodeURIComponent(formatBlobId(packed.id))}`)
    expect(blob_response.status).toBe(503)

    const skipped = await call_action('getStatus', { skip_blocked: true })
    expect(skipped.status).toBe(200)
    expect(skipped.body.blocked).toBe(false)

    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)
    expect(repo.blob_health.is_blocked()).toBe(true)
  })

  test('the blockade persists across a restart and skip removes the marker', async () => {
    const packed = await upload('persisted-blockade')
    const location = await pack_location(packed.id)
    await fs.truncate(repo.blobs.pack.pack_path(location.pack_id), 100)
    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)

    repo.close()
    repo = await open_repo()
    app = createApi(repo)
    expect(repo.blob_health.is_blocked()).toBe(true)
    const loaded = await call_action('getStatus')
    expect(loaded.status).toBe(200)
    expect(loaded.body.blocked).toBe(true)
    expect(loaded.body.fault.kind).toBe('pack-size')
    expect((await call_action('getQuickTags')).status).toBe(503)

    const skipped = await call_action('getStatus', { skip_blocked: true })
    expect(skipped.body.blocked).toBe(false)
    repo.close()
    repo = await open_repo()
    app = createApi(repo)
    expect(repo.blob_health.is_blocked()).toBe(false)
    expect((await call_action('getStatus')).body.blocked).toBe(false)
  })

  test('a missing Pack blocks reads', async () => {
    const packed = await upload('missing-pack-read')
    const location = await pack_location(packed.id)
    await fs.rm(repo.blobs.pack.pack_path(location.pack_id))

    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)
    expect(repo.blob_health.current_fault()).toMatchObject({
      kind: 'pack-missing',
      operation: 'read',
      pack_id: location.pack_id,
      blob_id: packed.id,
    })
    expect(repo.blob_health.status().recent_integrity_incidents).toEqual([])
  })

  test('a corrupt record header is recorded as silent corruption and blocks reads', async () => {
    const packed = await upload('record-header-corruption')
    const location = await pack_location(packed.id)
    const handle = await fs.open(repo.blobs.pack.pack_path(location.pack_id), 'r+')
    try {
      await handle.write(Buffer.from('X'), 0, 1, location.record_offset + 63)
    } finally {
      await handle.close()
    }

    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)
    const status = repo.blob_health.status()
    expect(status.fault).toMatchObject({
      kind: 'record-header',
      operation: 'read',
      pack_id: location.pack_id,
      blob_id: packed.id,
    })
    expect(status.recent_integrity_incidents[0]).toMatchObject({
      kind: 'record-header',
      pack_id: location.pack_id,
      blob_id: packed.id,
      resolved_at: null,
      source: 'read',
    })
  })

  test('a Pack truncated after a reader opens aborts that stream and blocks', async () => {
    const bytes = Buffer.alloc(4096, 0x41)
    const packed = await upload(bytes.toString())
    const location = await pack_location(packed.id)
    const handle = await repo.blobs.open(packed.id)
    expect(handle?.storage).toBe('pack')
    await fs.truncate(repo.blobs.pack.pack_path(location.pack_id), location.payload_offset + 10)
    const stream = handle!.create_stream(0, handle!.size - 1)
    await expect(async () => {
      for await (const _chunk of stream) {
        // Consume until the truncated stream ends or errors.
      }
    }).rejects.toThrow()
    handle!.release()
    expect(repo.blob_health.current_fault()).toMatchObject({
      kind: 'pack-size',
      operation: 'read',
      pack_id: location.pack_id,
      blob_id: packed.id,
    })
    expect(repo.blob_health.is_blocked()).toBe(true)
  })

  test('a write that selects a truncated Pack blocks immediately without appending', async () => {
    const first = await upload('first-write')
    const location = await pack_location(first.id)
    await fs.truncate(repo.blobs.pack.pack_path(location.pack_id), 100)
    const before = repo.db.prepare('SELECT count(*) AS n FROM blobs').get() as { n: number }

    await expect(upload('second-write')).rejects.toBeInstanceOf(BlobStorageBlockedError)

    expect(repo.blob_health.current_fault()).toMatchObject({
      kind: 'pack-size',
      operation: 'write',
      pack_id: location.pack_id,
    })
    expect(repo.db.prepare('SELECT count(*) AS n FROM blobs').get()).toEqual(before)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_pack_entries').get()).toEqual({ n: 1 })
    expect((await call_action('getStatus')).body.blocked).toBe(true)
  })

  test('corrupt Pack headers create a persistent incident and keep a known-bad Pack quarantined until verification passes', async () => {
    const bytes = Buffer.from('pack-header-corruption')
    const packed = await upload(bytes.toString())
    const location = await pack_location(packed.id)
    const pack_path = repo.blobs.pack.pack_path(location.pack_id)
    const handle = await fs.open(pack_path, 'r+')
    try {
      await handle.write(Buffer.from('XXXXXXXX'), 0, 8, 0)
    } finally {
      await handle.close()
    }

    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)
    const status = repo.blob_health.status()
    expect(status.fault?.kind).toBe('pack-header')
    const incident = status.recent_integrity_incidents[0]
    expect(incident).toMatchObject({
      kind: 'pack-header',
      pack_id: location.pack_id,
      resolved_at: null,
      source: 'read',
    })
    expect(status.recent_integrity_incidents).toHaveLength(1)

    expect((await call_action('getStatus', { skip_blocked: true })).body.blocked).toBe(false)
    repo.close()
    repo = await open_repo()
    app = createApi(repo)
    expect(repo.blob_health.is_blocked()).toBe(false)
    expect(repo.blob_health.status().active_pack_incidents).toBe(1)
    await expect(repo.blobs.read_all(packed.id)).rejects.toBeInstanceOf(BlobStorageBlockedError)
    const reblocked = await call_action('getStatus')
    expect(reblocked.body.blocked).toBe(true)
    expect(reblocked.body.fault.incident_id).toBe(incident.id)
    expect(repo.blob_health.status().recent_integrity_incidents).toHaveLength(1)

    const repair = await fs.open(pack_path, 'r+')
    try {
      await repair.write(encode_pack_header(location.pack_id), 0, 4096, 0)
    } finally {
      await repair.close()
    }
    expect((await call_action('getStatus', { skip_blocked: true })).body.blocked).toBe(false)
    await repo.gc.run('verify')
    const resolved = repo.blob_health.status()
    expect(resolved).toMatchObject({ blocked: false, active_pack_incidents: 0 })
    expect(resolved.recent_integrity_incidents[0]?.resolved_at).not.toBeNull()
    expect(await repo.blobs.read_all(packed.id)).toEqual(bytes)
  })

  test('deep verification records silent payload corruption and blocks the service', async () => {
    const bytes = Buffer.from('silent-payload-corruption')
    const packed = await upload(bytes.toString())
    const location = await pack_location(packed.id)
    const handle = await fs.open(repo.blobs.pack.pack_path(location.pack_id), 'r+')
    try {
      await handle.write(Buffer.from('X'), 0, 1, location.payload_offset)
    } finally {
      await handle.close()
    }

    await expect(repo.gc.run('verify')).rejects.toBeInstanceOf(BlobStorageBlockedError)
    const status = repo.blob_health.status()
    expect(status.fault).toMatchObject({
      kind: 'payload-hash',
      operation: 'verify',
      pack_id: location.pack_id,
      blob_id: packed.id,
    })
    expect(status.recent_integrity_incidents[0]).toMatchObject({
      kind: 'payload-hash',
      pack_id: location.pack_id,
      blob_id: packed.id,
      resolved_at: null,
      source: 'verify',
    })
    expect(status.recent_integrity_incidents[0]?.detail).toContain(packed.id)
    expect(repo.gc.status().pack_check.error).toContain('payload 的 SHA-256')
    expect((await call_action('getQuickTags')).status).toBe(503)

    repo.close()
    repo = await open_repo()
    app = createApi(repo)
    const loaded = await call_action('getStatus')
    expect(loaded.status).toBe(200)
    expect(loaded.body).toMatchObject({
      blocked: true,
      fault: { kind: 'payload-hash', operation: 'verify', pack_id: location.pack_id },
      active_pack_incidents: 1,
    })
  })

  test('a loose hash mismatch is recorded but does not trigger a Pack blockade', async () => {
    const bytes = Buffer.from('loose-hash-corruption')
    const loose = await upload(bytes.toString(), 'preview')
    const file_path = (await repo.blob_store.resolve_path(loose.id))!
    const handle = await fs.open(file_path, 'r+')
    try {
      await handle.write(Buffer.from('X'), 0, 1, 0)
    } finally {
      await handle.close()
    }

    await repo.gc.run('verify')
    const status = repo.blob_health.status()
    expect(status).toMatchObject({ blocked: false, active_pack_incidents: 0 })
    expect(status.recent_integrity_incidents[0]).toMatchObject({
      kind: 'loose-hash',
      blob_id: loose.id,
      resolved_at: null,
      source: 'verify',
    })
    const check = repo.gc.status().pack_check
    expect(check.issues).toBe(1)
    expect(check.report).toEqual([
      expect.objectContaining({ kind: 'loose', blob_id: loose.id }),
    ])

    const repair = await fs.open(file_path, 'r+')
    try {
      await repair.write(bytes, 0, bytes.length, 0)
    } finally {
      await repair.close()
    }
    await repo.gc.run('verify')
    expect(repo.blob_health.status().recent_integrity_incidents[0]?.resolved_at).not.toBeNull()
    expect(repo.gc.status().pack_check.issues).toBe(0)
  })
})
