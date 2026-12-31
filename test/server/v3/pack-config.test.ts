import { describe, expect, test } from 'vitest'
import { parse_v3_config } from '../../../src/server/config'

const base = {
  http_port: 44998,
  storage_path: './storage',
  blob_storage_path: './blobs',
}

describe('blob_pack YAML config', () => {
  test('accepts source and custom purposes, including an empty list', () => {
    expect(parse_v3_config({ ...base, blob_pack: { purposes: ['source', 'thumbnail'] } }, '/tmp/config'))
      .toMatchObject({ blob_pack: { purposes: ['source', 'thumbnail'] } })
    expect(parse_v3_config({ ...base, blob_pack: { purposes: [] } }, '/tmp/config'))
      .toMatchObject({ blob_pack: { purposes: [] } })
    expect(parse_v3_config(base, '/tmp/config')).not.toHaveProperty('blob_pack')
  })

  test('rejects invalid, duplicate and unknown Pack settings', () => {
    expect(() => parse_v3_config({ ...base, blob_pack: { purposes: ['Source'] } }, '/tmp/config'))
      .toThrow(/purpose 非法/)
    expect(() => parse_v3_config({ ...base, blob_pack: { purposes: ['source', 'source'] } }, '/tmp/config'))
      .toThrow(/重复/)
    expect(() => parse_v3_config({ ...base, blob_pack: { purposes: ['source'], size: 4 } }, '/tmp/config'))
      .toThrow()
    expect(() => parse_v3_config({ ...base, blob_pack: {} }, '/tmp/config')).toThrow()
  })
})
