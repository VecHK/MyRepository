import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { createApi } from '../../src/server/api'
import type { FileID } from '../../src/server/core/File'
import { initConfig } from '../../src/server/init/config'
import { initRepositoryInstance } from '../../src/server/init/repository'

let tmpdir: string
let app: ReturnType<typeof createApi>
let first_id: FileID
let second_id: FileID
let first_path: string
let second_path: string

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-fileid2path-'))
  const repo = await initRepositoryInstance(initConfig({
    http_port: 0,
    storage_path: path.join(tmpdir, 'storage'),
    filepool_path: path.join(tmpdir, 'files'),
  }))
  first_id = `${await repo.file_pool.requestFileNumber()}.jpg` as FileID
  second_id = `${await repo.file_pool.requestFileNumber()}.txt` as FileID
  await repo.file_pool.saveFile(first_id, Buffer.from('first'))
  await repo.file_pool.saveFile(second_id, Buffer.from('second'))
  first_path = path.resolve(repo.file_pool.getFilePath(first_id))
  second_path = path.resolve(repo.file_pool.getFilePath(second_id))
  app = createApi(repo)
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

test('fileid2path returns absolute paths in input order and per-item failures', async () => {
  const response = await request(app.callback())
    .post('/action')
    .send({
      action: 'fileid2path',
      payload: [first_id, 'does-not-exist.bin', second_id],
    })
  expect(response.status, response.text).toBe(200)
  expect(JSON.parse(response.text)).toEqual([
    { result: 'done', file_id: first_id, path: first_path },
    {
      result: 'failure',
      cause: expect.stringContaining('FileID[does-not-exist.bin]'),
    },
    { result: 'done', file_id: second_id, path: second_path },
  ])
})
