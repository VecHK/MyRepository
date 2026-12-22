import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { createClientStatic } from '../../../src/server/client-static'

let tmpdir: string
let client_dir: string
let app: Hono

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-client-static-'))
  client_dir = path.join(tmpdir, 'build')
  await fs.mkdir(path.join(client_dir, 'assets'), { recursive: true })
  await fs.writeFile(path.join(client_dir, 'index.html'), '<!doctype html>spa-index')
  await fs.writeFile(path.join(client_dir, 'assets', 'app.js'), 'console.log("asset")')
  await fs.writeFile(path.join(client_dir, 'plain.txt'), 'plain-file')
  await fs.writeFile(path.join(tmpdir, 'secret.txt'), 'secret')
  app = new Hono()
  app.get('/action', c => c.text('api-response'))
  app.use('*', createClientStatic(client_dir))
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

describe('Hono client static middleware', () => {
  test('serves index, hashed assets and ordinary static files with the existing cache policy', async () => {
    const index = await app.request('/')
    expect(index.status).toBe(200)
    expect(index.headers.get('cache-control')).toBe('no-cache')
    expect(index.headers.get('content-type')).toContain('text/html')
    expect(await index.text()).toContain('spa-index')

    const asset = await app.request('/assets/app.js')
    expect(asset.status).toBe(200)
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(asset.headers.get('content-type')).toContain('javascript')
    expect(await asset.text()).toContain('console.log')

    const plain = await app.request('/plain.txt')
    expect(plain.status).toBe(200)
    expect(plain.headers.get('cache-control')).toBe('public, max-age=3600')
  })

  test('falls back to index for SPA paths but not for missing files/assets', async () => {
    const route = await app.request('/library/item/42')
    expect(route.status).toBe(200)
    expect(route.headers.get('cache-control')).toBe('no-cache')
    expect(await route.text()).toContain('spa-index')

    const missing_asset = await app.request('/assets/missing.js')
    expect(missing_asset.status).toBe(404)
    const missing_file = await app.request('/missing.txt')
    expect(missing_file.status).toBe(404)
  })

  test('does not intercept API routes or serve files outside the client directory', async () => {
    const action = await app.request('/action')
    expect(await action.text()).toBe('api-response')
    const api_like = await app.request('/blobs/not-a-blob-id')
    expect(api_like.status).toBe(404)
    expect(await api_like.text()).not.toContain('spa-index')

    const traversal = await app.request('/%2e%2e/secret.txt')
    expect(traversal.status).toBe(404)
    expect(await traversal.text()).not.toContain('secret')
  })

  test('HEAD returns the same headers without a body', async () => {
    const response = await app.request('/assets/app.js', { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe(String((await fs.stat(path.join(client_dir, 'assets', 'app.js'))).size))
    expect(await response.text()).toBe('')
  })
})
