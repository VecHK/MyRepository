import path from 'path'
import { parseConfig } from '../../src/server/legacy/config/env'

const base = path.resolve('test-config-base')

test('parseConfig 读取端口和独立路径', () => {
  const config = parseConfig({
    HTTP_PORT: '44998',
    STORAGE_PATH: './storage',
    FILEPOOL_PATH: './other-files',
  }, base)

  expect(config.http_port).toBe(44998)
  expect(config.storage_path).toBe(path.resolve(base, './storage'))
  expect(config.filepool_path).toBe(path.resolve(base, './other-files'))
})

test('parseConfig 缺少环境变量时报错', () => {
  expect(() => parseConfig({ STORAGE_PATH: './storage', FILEPOOL_PATH: './files' }, base))
    .toThrow('HTTP_PORT')
  expect(() => parseConfig({ HTTP_PORT: '44998', FILEPOOL_PATH: './files' }, base))
    .toThrow('STORAGE_PATH')
  expect(() => parseConfig({ HTTP_PORT: '44998', STORAGE_PATH: './storage' }, base))
    .toThrow('FILEPOOL_PATH')
})

test('parseConfig 拒绝非法端口', () => {
  for (const port of ['0', '65536', 'abc', '1.5', '-1', '']) {
    expect(() => parseConfig({
      HTTP_PORT: port,
      STORAGE_PATH: './storage',
      FILEPOOL_PATH: './files',
    }, base)).toThrow('HTTP_PORT')
  }
})

test('parseConfig 拒绝空白路径', () => {
  expect(() => parseConfig({
    HTTP_PORT: '44998',
    STORAGE_PATH: '   ',
    FILEPOOL_PATH: './files',
  }, base)).toThrow('STORAGE_PATH')
})
