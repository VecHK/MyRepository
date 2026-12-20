import { create_tar } from '../../src/web/views/Library/shared/tar'

function decode_text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

function parse_octal(bytes: Uint8Array, offset: number, length: number): number {
  const text = decode_text(bytes.subarray(offset, offset + length))
    .replace(/\0.*$/, '')
    .trim()
  return parseInt(text, 8)
}

function block_at(bytes: Uint8Array, offset: number): Uint8Array {
  return bytes.subarray(offset, offset + 512)
}

test('creates a PAX/USTAR archive with timestamps and data', async () => {
  const data = new Uint8Array([1, 2, 3, 4, 5])
  const blob = create_tar([{
    name: '测试.jpg',
    data: new Blob([data]),
    birth_time: 1700000000,
    mtime: 1700000100,
  }])
  const bytes = new Uint8Array(await blob.arrayBuffer())

  expect(bytes.length % 512).toBe(0)

  const pax_header = block_at(bytes, 0)
  expect(String.fromCharCode(pax_header[156])).toBe('x')
  const pax_size = parse_octal(pax_header, 124, 12)
  const pax_payload = bytes.subarray(512, 512 + pax_size)
  const pax_text = decode_text(pax_payload)

  expect(pax_text).toContain('path=测试.jpg')
  expect(pax_text).toContain('mtime=1700000100')
  expect(pax_text).toContain('SCHILY.birthtime=1700000000')
  expect(pax_text).toContain('LIBARCHIVE.creationtime=1700000000')

  const file_offset = 512 + Math.ceil(pax_size / 512) * 512
  const file_header = block_at(bytes, file_offset)
  expect(String.fromCharCode(file_header[156])).toBe('0')
  expect(parse_octal(file_header, 136, 12)).toBe(1700000100)
  expect(parse_octal(file_header, 124, 12)).toBe(data.length)

  const file_data_offset = file_offset + 512
  expect([...bytes.subarray(file_data_offset, file_data_offset + data.length)]).toEqual([1, 2, 3, 4, 5])
  expect(bytes.length).toBe(file_data_offset + 512 + 1024)
})

test('uses PAX path for long filenames', async () => {
  const name = '长'.repeat(80) + '.jpg'
  const blob = create_tar([{
    name,
    data: new Blob([new Uint8Array([9])]),
    birth_time: 1,
    mtime: 2,
  }])
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const pax_size = parse_octal(block_at(bytes, 0), 124, 12)
  const pax_text = decode_text(bytes.subarray(512, 512 + pax_size))

  expect(pax_text).toContain(`path=${name}`)
})

test('writes two zero blocks at the end', async () => {
  const blob = create_tar([])
  const bytes = new Uint8Array(await blob.arrayBuffer())
  expect(bytes).toEqual(new Uint8Array(1024))
})

test('writes directory entries with a trailing slash', async () => {
  const blob = create_tar([{
    name: 'file_pool/',
    data: new Blob(),
    birth_time: 1,
    mtime: 2,
    kind: 'directory',
  }])
  const bytes = new Uint8Array(await blob.arrayBuffer())
  expect(String.fromCharCode(block_at(bytes, 0)[156])).toBe('x')
  const pax_size = parse_octal(block_at(bytes, 0), 124, 12)
  const header_offset = 512 + Math.ceil(pax_size / 512) * 512
  const header = block_at(bytes, header_offset)
  expect(String.fromCharCode(header[156])).toBe('5')
  expect(parse_octal(header, 100, 8)).toBe(0o755)
})
