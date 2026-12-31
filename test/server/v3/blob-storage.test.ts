import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createApi } from '../../../src/server/api'
import { sha256_stream } from '../../../src/server/blobs'
import {
  BlobStore,
  assert_blob_storage_locations_available,
  assert_no_blob_location_conflicts,
  prepare_blob_storage,
  rebase_blob_storage_for_staging,
  type BlobStorageConfig,
} from '../../../src/server/blob-store'
import { DEFAULT_RUNTIME_CONFIG_PATH, load_v3_config, parse_v3_config } from '../../../src/server/config'
import { open_v3_repository } from '../../../src/server/repo/repository'
import { create_v3_storage } from '../../../src/server/storage'
import { hono_request } from './hono-test-client'
import { create_test_image_service } from './image-service-fixture'

let tmpdir: string

beforeEach(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-blob-storage-'))
})

afterEach(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function configWithLocations(
  locations: Record<string, string>,
): BlobStorageConfig {
  return {
    blob_storage_path: path.join(tmpdir, 'blobs'),
    blob_storage_locations: locations,
  }
}

function shardPath(root: string, blob_id: string): string {
  return path.join(root, blob_id.slice(0, 2), blob_id.slice(2, 4), blob_id)
}

function binary_parser(
  res: NodeJS.ReadableStream,
  callback: (err: Error | null, body?: Buffer) => void,
) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
  res.on('error', (error: Error) => callback(error))
}

async function sha256(data: string): Promise<string> {
  const { createHash } = await import('node:crypto')
  return createHash('sha256').update(data).digest('hex')
}

describe('YAML runtime config', () => {
  test('defaults to myrepository.local.yaml next to the repository', () => {
    const repo_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
    expect(DEFAULT_RUNTIME_CONFIG_PATH).toBe(path.join(repo_root, 'myrepository.local.yaml'))
  })

  test('missing local config reports a clear error and never falls back to the sample', async () => {
    const config_dir = path.join(tmpdir, 'missing-config')
    await fs.mkdir(config_dir, { recursive: true })
    const sample_path = path.join(config_dir, 'myrepository.sample.yaml')
    await fs.writeFile(sample_path, [
      'http_port: 45001',
      'storage_path: ./storage',
      'blob_storage_path: ./storage/blobs',
    ].join('\n'))
    const local_path = path.join(config_dir, 'myrepository.local.yaml')

    await expect(load_v3_config(local_path)).rejects.toThrow(`找不到配置文件：${local_path}`)
    await expect(load_v3_config(local_path)).rejects.toThrow(/myrepository\.sample\.yaml/)
  })

  test('the checked-in sample config is valid YAML for the current schema', async () => {
    const repo_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
    const config = await load_v3_config(path.join(repo_root, 'myrepository.sample.yaml'))
    expect(config.http_port).toBe(44998)
    expect(config.storage_path).toBe(path.join(repo_root, 'storage'))
    expect(config.blob_storage_path).toBe(path.join(repo_root, 'storage', 'blobs'))
  })

  test('parses purpose locations relative to the YAML file and keeps source unconfigurable', async () => {
    const config_dir = path.join(tmpdir, 'config')
    await fs.mkdir(config_dir, { recursive: true })
    const config_path = path.join(config_dir, 'myrepository.yaml')
    await fs.writeFile(config_path, [
      'http_port: 45001',
      'storage_path: ../meta',
      'blob_storage_path: ../blobs',
      'blob_storage_locations:',
      '  thumbnail: ../ssd-thumbs',
      '  derived: /tmp/derived',
    ].join('\n'))

    const config = await load_v3_config(config_path)
    expect(config).toEqual({
      http_port: 45001,
      storage_path: path.join(tmpdir, 'meta'),
      blob_storage_path: path.join(tmpdir, 'blobs'),
      blob_storage_locations: {
        thumbnail: path.join(tmpdir, 'ssd-thumbs'),
        derived: '/tmp/derived',
      },
    })
  })

  test('requires blob_storage_path and rejects invalid purpose keys or source mapping', async () => {
    expect(() => parse_v3_config({
      http_port: 44998,
      storage_path: './storage',
    }, tmpdir)).toThrow()
    expect(() => parse_v3_config({
      http_port: 44998,
      storage_path: './storage',
      blob_storage_path: './blobs',
      blob_storage_locations: { Thumbnail: './ssd' },
    }, tmpdir)).toThrow(/小写字母/)
    expect(() => parse_v3_config({
      http_port: 44998,
      storage_path: './storage',
      blob_storage_path: './blobs',
      blob_storage_locations: { source: './ssd' },
    }, tmpdir)).toThrow(/不能配置 source/)
    expect(() => parse_v3_config({
      http_port: 44998,
      storage_path: './storage',
      blob_storage_path: './blobs',
      unknown: true,
    }, tmpdir)).toThrow()
  })

  test('YAML duplicate keys fail instead of silently accepting the last one', async () => {
    const config_path = path.join(tmpdir, 'duplicate.yaml')
    // Build the text directly; YAML.stringify would not produce duplicates.
    await fs.writeFile(config_path, [
      'http_port: 44998',
      'http_port: 45000',
      'storage_path: ./storage',
      'blob_storage_path: ./blobs',
    ].join('\n'))
    await expect(load_v3_config(config_path)).rejects.toThrow(/YAML/)
  })
})

test('Blob image metadata follows content and dedup repairs legacy missing geometry', async () => {
  const config = configWithLocations({})
  await prepare_blob_storage(config)
  const repo = await open_v3_repository(
    path.join(tmpdir, 'meta-metadata'),
    config,
    create_test_image_service(),
  )
  try {
    const png = await sharp({
      create: { width: 3, height: 4, channels: 3, background: '#123456' },
    }).png().toBuffer()
    // Opaque FileIDs/filenames must not hide an image from metadata probing.
    const first = await repo.upload_blob({ bytes: png, filename: '12' })
    expect(first).toMatchObject({ mime: 'image/png', width: 3, height: 4 })

    // Simulate a row written by the old filename-based probe, then re-upload
    // the same content with an image extension: dedup should repair the row.
    repo.db.prepare(
      `UPDATE blobs SET mime='application/octet-stream', width=NULL, height=NULL WHERE id=?`,
    ).run(first.id)
    const repaired = await repo.upload_blob({ bytes: png, filename: 'photo.jfif' })
    expect(repaired).toMatchObject({ id: first.id, mime: 'image/png', width: 3, height: 4 })
    expect(repo.db.prepare('SELECT mime, width, height FROM blobs WHERE id=?').get(first.id))
      .toEqual({ mime: 'image/png', width: 3, height: 4 })
    const item = await repo.add_item({ role: 'image', blob_id: first.id, title: 'opaque image' })
    expect(item.blob).toMatchObject({ mime: 'image/png', width: 3, height: 4 })
  } finally {
    repo.close()
  }
})

describe('BlobStore purpose locations', () => {
  test('writes source to the built-in source dir, custom purposes to their mapped root, and unmapped purposes to the default', async () => {
    const custom_root = path.join(tmpdir, 'ssd-thumbnails')
    await fs.mkdir(custom_root, { recursive: true })
    const config = configWithLocations({ thumbnail: custom_root })
    await prepare_blob_storage(config)
    const store = new BlobStore(config)
    const metadata = { mime: 'text/plain', width: null, height: null }

    const source = await store.write_bytes(Buffer.from('source-bytes'), metadata, 'source')
    const custom = await store.write_bytes(Buffer.from('thumbnail-bytes'), metadata, 'thumbnail')
    const fallback = await store.write_bytes(Buffer.from('preview-bytes'), metadata, 'preview')

    expect(await fs.readFile(shardPath(path.join(config.blob_storage_path, 'source'), source.id), 'utf8'))
      .toBe('source-bytes')
    expect(await fs.readFile(shardPath(custom_root, custom.id), 'utf8'))
      .toBe('thumbnail-bytes')
    expect(await fs.readFile(shardPath(path.join(config.blob_storage_path, 'preview'), fallback.id), 'utf8'))
      .toBe('preview-bytes')
    await expect(fs.stat(path.join(config.blob_storage_path, 'thumbnail'))).rejects.toThrow()
    expect(() => store.write_root('Bad_Purpose')).toThrow(/小写字母/)
  })

  test('a configured but unavailable location fails rather than falling back to the default', async () => {
    const missing_root = path.join(tmpdir, 'unmounted-ssd')
    const store = new BlobStore(configWithLocations({ thumbnail: missing_root }))
    await expect(store.write_bytes(
      Buffer.from('thumb'), { mime: 'text/plain', width: null, height: null }, 'thumbnail',
    )).rejects.toThrow(/blob location 不可用/)
    await expect(fs.stat(path.join(tmpdir, 'blobs', 'thumbnail'))).rejects.toThrow()
  })

  test('the same content can be copied to multiple purpose locations', async () => {
    const custom_root = path.join(tmpdir, 'ssd-thumbnails')
    await fs.mkdir(custom_root, { recursive: true })
    const store = new BlobStore(configWithLocations({ thumbnail: custom_root }))
    const bytes = Buffer.from('same bytes')
    const metadata = { mime: 'text/plain', width: null, height: null }
    const source = await store.write_bytes(bytes, metadata, 'source')
    const thumbnail = await store.write_bytes(bytes, metadata, 'thumbnail')
    expect(thumbnail.id).toBe(source.id)
    await expect(fs.stat(shardPath(path.join(tmpdir, 'blobs', 'source'), source.id))).resolves.toBeDefined()
    await expect(fs.stat(shardPath(custom_root, source.id))).resolves.toBeDefined()
  })

  test('a staged upload is published by its precomputed hash without consuming the temp file', async () => {
    const custom_root = path.join(tmpdir, 'ssd-thumbnails')
    await fs.mkdir(custom_root, { recursive: true })
    const store = new BlobStore(configWithLocations({ thumbnail: custom_root }))
    const staged = path.join(tmpdir, 'staged-upload.tmp')
    const bytes = Buffer.from('streamed upload bytes')
    await fs.writeFile(staged, bytes)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const metadata = { mime: 'text/plain', width: null, height: null }

    const written = await store.write_staged_file(staged, hash, metadata, 'thumbnail')
    const target = shardPath(custom_root, hash)
    expect(written).toEqual({
      id: hash,
      size: bytes.length,
      mime: 'text/plain',
      width: null,
      height: null,
    })
    expect(await fs.readFile(target)).toEqual(bytes)
    expect(await fs.readFile(staged)).toEqual(bytes)

    const duplicate = await store.write_staged_file(staged, hash, metadata, 'thumbnail')
    expect(duplicate).toEqual(written)
    await fs.rm(staged)
    expect(await fs.readFile(target)).toEqual(bytes)
  })

  test('a staged upload falls back to copy when hard links are unavailable', async () => {
    const custom_root = path.join(tmpdir, 'ssd-upload-fallback')
    await fs.mkdir(custom_root, { recursive: true })
    const store = new BlobStore(configWithLocations({ thumbnail: custom_root }))
    const staged = path.join(tmpdir, 'staged-cross-device.tmp')
    const bytes = Buffer.from('copy fallback bytes')
    await fs.writeFile(staged, bytes)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const link = vi.spyOn(fs, 'link').mockRejectedValueOnce(
      Object.assign(new Error('cross-device link'), { code: 'EXDEV' }),
    )
    try {
      const written = await store.write_staged_file(
        staged,
        hash,
        { mime: 'text/plain', width: null, height: null },
        'thumbnail',
      )
      expect(written.id).toBe(hash)
      expect(await fs.readFile(shardPath(custom_root, hash))).toEqual(bytes)
    } finally {
      link.mockRestore()
    }
  })

  test('a failed fallback copy never leaves a partial file at the content-addressed target', async () => {
    const custom_root = path.join(tmpdir, 'ssd-upload-atomic')
    await fs.mkdir(custom_root, { recursive: true })
    const store = new BlobStore(configWithLocations({ thumbnail: custom_root }))
    const staged = path.join(tmpdir, 'staged-atomic-source.tmp')
    const bytes = Buffer.from('complete bytes only')
    await fs.writeFile(staged, bytes)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const metadata = { mime: 'text/plain', width: null, height: null }
    const target = shardPath(custom_root, hash)
    const link = vi.spyOn(fs, 'link').mockRejectedValueOnce(
      Object.assign(new Error('cross-device link'), { code: 'EXDEV' }),
    )
    const copy = vi.spyOn(fs, 'copyFile').mockImplementationOnce(async (_source, destination) => {
      await fs.writeFile(destination, Buffer.from('partial'))
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    })
    try {
      await expect(store.write_staged_file(staged, hash, metadata, 'thumbnail'))
        .rejects.toThrow('disk full')
      await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      link.mockRestore()
      copy.mockRestore()
    }

    const retried = await store.write_staged_file(staged, hash, metadata, 'thumbnail')
    expect(retried.id).toBe(hash)
    expect(await fs.readFile(target)).toEqual(bytes)
  })

  test('a staged upload rejects a size that disagrees with the staged file', async () => {
    const custom_root = path.join(tmpdir, 'ssd-upload-size-check')
    await fs.mkdir(custom_root, { recursive: true })
    const store = new BlobStore(configWithLocations({ thumbnail: custom_root }))
    const staged = path.join(tmpdir, 'staged-size-source.tmp')
    const bytes = Buffer.from('size check')
    await fs.writeFile(staged, bytes)
    const hash = createHash('sha256').update(bytes).digest('hex')

    await expect(store.write_staged_file(
      staged,
      hash,
      { mime: 'text/plain', width: null, height: null },
      'thumbnail',
      bytes.length + 1,
    )).rejects.toThrow(/大小不一致/)
    await expect(fs.stat(shardPath(custom_root, hash))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('read roots are other purposes first, source last; resolution falls back when a copy is missing', async () => {
    const custom_root = path.join(tmpdir, 'ssd-thumbnails')
    await fs.mkdir(custom_root, { recursive: true })
    const config = configWithLocations({ thumbnail: custom_root })
    const store = new BlobStore(config)
    const metadata = { mime: 'text/plain', width: null, height: null }
    const bytes = Buffer.from('lookup-order')
    const written = await store.write_bytes(bytes, metadata, 'source')
    const preview = await store.write_bytes(bytes, metadata, 'preview')
    expect(preview.id).toBe(written.id)

    const preview_root = path.join(tmpdir, 'blobs', 'preview')
    expect(await store.read_roots()).toEqual([
      custom_root,
      preview_root,
      path.join(tmpdir, 'blobs', 'source'),
    ])
    expect(await store.resolve_path(written.id)).toBe(shardPath(preview_root, written.id))
    await fs.rm(shardPath(preview_root, written.id))
    expect(await store.resolve_path(written.id)).toBe(
      shardPath(path.join(tmpdir, 'blobs', 'source'), written.id),
    )
    await fs.rm(shardPath(path.join(tmpdir, 'blobs', 'source'), written.id))
    expect(await store.resolve_path(written.id)).toBeNull()
  })

  test('staging rebase moves only blob roots that live inside storage', () => {
    const storage_path = path.join(tmpdir, 'storage')
    const staging_path = path.join(tmpdir, '.storage.import-1')
    const rebased = rebase_blob_storage_for_staging({
      blob_storage_path: path.join(storage_path, 'blobs'),
      blob_storage_locations: {
        thumbnail: path.join(storage_path, 'thumbs'),
        external: '/Volumes/SSD/myro-thumbs',
      },
    }, storage_path, staging_path)
    expect(rebased.blob_storage_path).toBe(path.join(staging_path, 'blobs'))
    expect(rebased.blob_storage_locations.thumbnail).toBe(path.join(staging_path, 'thumbs'))
    expect(rebased.blob_storage_locations.external).toBe('/Volumes/SSD/myro-thumbs')
  })
})

describe('startup conflict check', () => {
  test('a mapped purpose with an existing default directory fails, even if empty, with no bypass', async () => {
    const custom_root = path.join(tmpdir, 'ssd')
    await fs.mkdir(custom_root, { recursive: true })
    const config = configWithLocations({ thumbnail: custom_root })
    await fs.mkdir(path.join(config.blob_storage_path, 'thumbnail'), { recursive: true })
    expect(() => assert_no_blob_location_conflicts(config)).toThrow(/位置冲突/)
    await expect(prepare_blob_storage(config)).rejects.toThrow(/thumbnail/)
  })

  test('custom locations must exist and be directories before preparing storage', async () => {
    const missing_root = path.join(tmpdir, 'missing-thumbnails')
    const missing = configWithLocations({ thumbnail: missing_root })
    await expect(assert_blob_storage_locations_available(missing)).rejects.toThrow(/不存在.*thumbnail|thumbnail.*不存在/)
    await expect(prepare_blob_storage(missing)).rejects.toThrow(/不存在/)
    await expect(fs.stat(path.join(missing.blob_storage_path, 'source'))).rejects.toThrow()

    const file_root = path.join(tmpdir, 'thumbnail-file')
    await fs.writeFile(file_root, 'not a directory')
    await expect(assert_blob_storage_locations_available(configWithLocations({ thumbnail: file_root })))
      .rejects.toThrow(/不是目录/)

    const empty_root = path.join(tmpdir, 'empty-thumbnail-root')
    await fs.mkdir(empty_root)
    await expect(assert_blob_storage_locations_available(configWithLocations({ thumbnail: empty_root })))
      .resolves.toBeUndefined()
  })

  test('managed blob roots may not equal or contain one another', () => {
    const blob_base = path.join(tmpdir, 'blobs')
    const nested = path.join(tmpdir, 'a', 'b')
    const config = (blob_storage_path: string, locations: Record<string, string>): BlobStorageConfig => ({
      blob_storage_path,
      blob_storage_locations: locations,
    })

    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      a: path.join(tmpdir, 'a'),
      b: nested,
    }))).toThrow(/包含关系/)
    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      a: path.join(tmpdir, 'a'),
      c: path.join(tmpdir, 'a', 'c'),
    }))).toThrow(/包含关系/)
    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      a: path.join(tmpdir, 'a'),
      b: path.join(tmpdir, 'a'),
    }))).toThrow(/包含关系/)
    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      inside: path.join(blob_base, 'thumbnail'),
    }))).toThrow(/包含关系/)
    expect(() => assert_no_blob_location_conflicts(config(path.join(tmpdir, 'a'), {
      child: nested,
    }))).toThrow(/包含关系/)
    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      parent: tmpdir,
    }))).toThrow(/包含关系/)
    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      same: blob_base,
    }))).toThrow(/包含关系/)

    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      a: path.join(tmpdir, 'a'),
      c: path.join(tmpdir, 'c'),
    }))).not.toThrow()
    expect(() => assert_no_blob_location_conflicts(config(blob_base, {
      prefix_only: path.join(tmpdir, 'blobs-other'),
    }))).not.toThrow()
  })
})

describe('HTTP blob purpose handling', () => {
  test('POST /blobs accepts purpose, defaults to source, and GET finds the content anywhere', async () => {
    const custom_root = path.join(tmpdir, 'ssd-thumbnails')
    await fs.mkdir(custom_root, { recursive: true })
    const config = configWithLocations({ thumbnail: custom_root })
    await prepare_blob_storage(config)
    const storage_path = path.join(tmpdir, 'meta')
    const repo = await open_v3_repository(storage_path, config, create_test_image_service())
    const app = createApi(repo)
    try {
      const bytes = Buffer.from('purpose-upload', 'utf8')
      const thumbnail = await hono_request(app)
        .post('/blobs')
        .field('purpose', 'thumbnail')
        .attach('file', bytes, 'note.txt')
      expect(thumbnail.status, thumbnail.text).toBe(200)
      const hash = await sha256('purpose-upload')
      expect(thumbnail.body.id).toBe(`$blob_${hash}`)
      await expect(fs.stat(shardPath(custom_root, hash))).resolves.toBeDefined()
      await expect(fs.stat(path.join(config.blob_storage_path, 'source', hash.slice(0, 2)))).rejects.toThrow()

      const source = await hono_request(app)
        .post('/blobs')
        .attach('file', bytes, 'note.txt')
      expect(source.status, source.text).toBe(200)
      expect(source.body.id).toBe(thumbnail.body.id)
      // Global content dedup reuses the existing copy; purpose only decides
      // where content without any copy is physically placed.
      await expect(fs.stat(shardPath(path.join(config.blob_storage_path, 'source'), hash))).rejects.toThrow()

      // A legacy source copy can still serve as a read fallback.
      await repo.blob_store.write_bytes(bytes, { mime: 'text/plain', width: null, height: null }, 'source')
      await fs.rm(shardPath(custom_root, hash))
      const fallback = await hono_request(app).get(`/blobs/${thumbnail.body.id}`)
      expect(fallback.status).toBe(200)
      expect(fallback.text).toBe('purpose-upload')

      const bad = await hono_request(app)
        .post('/blobs')
        .field('purpose', 'Bad')
        .attach('file', Buffer.from('bad-purpose'), 'bad.txt')
      expect(bad.status).toBe(400)
      const empty = await hono_request(app)
        .post('/blobs')
        .field('purpose', '')
        .attach('file', Buffer.from('empty-purpose'), 'empty.txt')
      expect(empty.status).toBe(400)
      // Deduplication must not bypass purpose validation for existing content.
      const duplicate_bad = await hono_request(app)
        .post('/blobs')
        .field('purpose', 'Bad')
        .attach('file', bytes, 'note.txt')
      expect(duplicate_bad.status).toBe(400)
      const duplicate_empty = await hono_request(app)
        .post('/blobs')
        .field('purpose', '')
        .attach('file', bytes, 'note.txt')
      expect(duplicate_empty.status).toBe(400)
    } finally {
      repo.close()
    }
  })

  test('streamed upload SHA-256 matches a direct file read, the downloaded bytes and the stored file stream', async () => {
    const storage_path = path.join(tmpdir, 'meta-streamed')
    const config = configWithLocations({})
    await prepare_blob_storage(config)
    const repo = await open_v3_repository(storage_path, config, create_test_image_service())
    const app = createApi(repo)
    try {
      const bytes = Buffer.alloc(1024 * 1024 + 123)
      for (let index = 0; index < bytes.length; index += 1) {
        bytes[index] = (index * 31 + 7) & 0xff
      }
      const source_path = path.join(tmpdir, 'streamed-source.bin')
      await fs.writeFile(source_path, bytes)
      const direct_bytes = await fs.readFile(source_path)
      const expected_hash = createHash('sha256').update(direct_bytes).digest('hex')
      const response = await hono_request(app)
        .post('/blobs')
        .attach('file', source_path)
      expect(response.status, response.text).toBe(200)
      expect(response.body).toMatchObject({
        id: `$blob_${expected_hash}`,
        size: bytes.length,
        mime: 'application/octet-stream',
      })
      const target = shardPath(path.join(config.blob_storage_path, 'source'), expected_hash)
      expect((await fs.readFile(target)).equals(direct_bytes)).toBe(true)

      const downloaded = await hono_request(app)
        .get(`/blobs/${response.body.id}`)
        .buffer(true)
        .parse(binary_parser)
      expect(downloaded.status).toBe(200)
      const downloaded_bytes = downloaded.body as Buffer
      expect(createHash('sha256').update(downloaded_bytes).digest('hex')).toBe(expected_hash)
      expect(downloaded_bytes.equals(direct_bytes)).toBe(true)

      expect(await sha256_stream(createReadStream(target))).toBe(expected_hash)
    } finally {
      repo.close()
    }
  })

  test('thumbnail generation uses the thumbnail location and book-texture assets use derived', async () => {
    const thumbnail_root = path.join(tmpdir, 'ssd-thumbnails')
    const derived_root = path.join(tmpdir, 'ssd-derived')
    await fs.mkdir(thumbnail_root, { recursive: true })
    await fs.mkdir(derived_root, { recursive: true })
    const config = configWithLocations({ thumbnail: thumbnail_root, derived: derived_root })
    await prepare_blob_storage(config)
    const repo = await open_v3_repository(path.join(tmpdir, 'meta'), config, create_test_image_service())
    const app = createApi(repo)
    try {
      const png = await sharp({
        create: { width: 120, height: 160, channels: 3, background: '#336699' },
      }).png().toBuffer()
      const source = await repo.upload_blob({ bytes: png, filename: 'page.png' })
      const image = await repo.add_item({ role: 'image', blob_id: source.id, title: 'page' })
      const view = await repo.get_item(image.id)
      expect(view.cover?.blob_id).toMatch(/^[0-9a-f]{64}$/)
      await expect(fs.stat(shardPath(thumbnail_root, view.cover!.blob_id))).resolves.toBeDefined()
      await expect(fs.stat(path.join(tmpdir, 'blobs', 'thumbnail'))).rejects.toThrow()

      const action = await hono_request(app).post('/action').send({
        action: 'generateBookTexture',
        payload: {
          mode: 'no-spine',
          direction: 'ltr',
          sources: [{ file_id: source.id, crop: { x: 0, y: 0, width: 1, height: 1 } }],
        },
      })
      expect(action.status, action.text).toBe(200)
      const front_id = action.body.assets.faces.front.file_id as string
      expect(front_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
      await expect(fs.stat(shardPath(derived_root, front_id.slice(6)))).resolves.toBeDefined()
      await expect(fs.stat(path.join(tmpdir, 'blobs', 'derived'))).rejects.toThrow()
    } finally {
      repo.close()
    }
  })
})
