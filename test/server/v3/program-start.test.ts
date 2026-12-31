import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vitest'

import { parse_v3_config } from '../../../src/server/config'
import programStart from '../../../src/server/program-start'
import { create_test_image_service } from './image-service-fixture'

describe('v3 program-start config', () => {
  test('resolves storage paths relative to the config file directory', () => {
    const repo_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
    const config = parse_v3_config({
      http_port: 45001,
      storage_path: './storage-test',
      blob_storage_path: './blobs-test',
      blob_storage_locations: { thumbnail: './thumbnails-test' },
    }, repo_root)

    expect(config.http_port).toBe(45001)
    expect(config.storage_path).toBe(path.join(repo_root, 'storage-test'))
    expect(config.blob_storage_path).toBe(path.join(repo_root, 'blobs-test'))
    expect(config.blob_storage_locations).toEqual({
      thumbnail: path.join(repo_root, 'thumbnails-test'),
    })
  })
})

test('programStart rejects a missing custom blob location before touching storage', async () => {
  const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-program-start-missing-'))
  try {
    const storage_path = path.join(tmpdir, 'storage')
    const blob_storage_path = path.join(tmpdir, 'blobs')
    const config_path = path.join(tmpdir, 'myrepository.local.yaml')
    await fs.writeFile(config_path, [
      'http_port: 45001',
      `storage_path: ${JSON.stringify(storage_path)}`,
      `blob_storage_path: ${JSON.stringify(blob_storage_path)}`,
      'blob_storage_locations:',
      `  thumbnail: ${JSON.stringify(path.join(tmpdir, 'missing-thumbnails'))}`,
    ].join('\n'))
    await expect(programStart(config_path, create_test_image_service()))
      .rejects.toThrow(/blob 存储位置不存在.*thumbnail|thumbnail.*blob 存储位置不存在/)
    await expect(fs.stat(storage_path)).rejects.toThrow()
    await expect(fs.stat(blob_storage_path)).rejects.toThrow()
  } finally {
    await fs.rm(tmpdir, { recursive: true, force: true })
  }
})

test('programStart can initialize a fresh storage whose blob base is inside it', async () => {
  const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-program-start-'))
  try {
    const config_path = path.join(tmpdir, 'myrepository.yaml')
    await fs.writeFile(config_path, [
      'http_port: 45001',
      'storage_path: ./storage',
      'blob_storage_path: ./storage/blobs',
    ].join('\n'))
    const { repo, config } = await programStart(config_path, create_test_image_service())
    try {
      expect(config.blob_storage_path).toBe(path.join(tmpdir, 'storage', 'blobs'))
      expect(JSON.parse(await fs.readFile(path.join(config.storage_path, 'version.json'), 'utf8'))).toBe(4)
      expect((await fs.stat(config.blob_storage_path)).isDirectory()).toBe(true)
    } finally {
      repo.close()
    }
  } finally {
    await fs.rm(tmpdir, { recursive: true, force: true })
  }
})

test('programStart refuses a versioned storage whose database file is missing', async () => {
  const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-program-start-missing-db-'))
  try {
    const storage_path = path.join(tmpdir, 'storage')
    const blob_storage_path = path.join(tmpdir, 'blobs')
    await fs.mkdir(storage_path, { recursive: true })
    await fs.writeFile(path.join(storage_path, 'version.json'), '4')
    const config_path = path.join(tmpdir, 'myrepository.yaml')
    await fs.writeFile(config_path, [
      'http_port: 45001',
      `storage_path: ${JSON.stringify(storage_path)}`,
      `blob_storage_path: ${JSON.stringify(blob_storage_path)}`,
    ].join('\n'))

    await expect(programStart(config_path, create_test_image_service()))
      .rejects.toThrow(/缺少数据库文件/)
    await expect(fs.stat(path.join(storage_path, 'myrepository.db'))).rejects.toThrow()
    expect(JSON.parse(await fs.readFile(path.join(storage_path, 'version.json'), 'utf8'))).toBe(4)
  } finally {
    await fs.rm(tmpdir, { recursive: true, force: true })
  }
})
