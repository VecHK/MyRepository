const BLOCK_SIZE = 512
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type TarEntry = {
  name: string
  data: Blob
  birth_time: number
  mtime: number
}

function concat_bytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function write_text(target: Uint8Array, offset: number, value: string, length: number) {
  const bytes = encoder.encode(value)
  const size = Math.min(bytes.length, length)
  target.set(bytes.subarray(0, size), offset)
}

function write_octal(target: Uint8Array, offset: number, value: number, length: number) {
  const text = value.toString(8).padStart(length - 1, '0')
  write_text(target, offset, `${text}\0`, length)
}

function make_header(
  name: string,
  size: number,
  mtime: number,
  typeflag: '0' | 'x',
): Uint8Array {
  const header = new Uint8Array(BLOCK_SIZE)

  write_text(header, 0, name, 100)
  write_octal(header, 100, 0o644, 8)
  write_octal(header, 108, 0, 8)
  write_octal(header, 116, 0, 8)
  write_octal(header, 124, size, 12)
  write_octal(header, 136, mtime, 12)
  header.fill(0x20, 148, 156)
  write_text(header, 156, typeflag, 1)
  write_text(header, 257, 'ustar\0', 6)
  write_text(header, 263, '00', 2)
  write_text(header, 265, 'root', 32)
  write_text(header, 297, 'root', 32)
  write_octal(header, 329, 0, 8)
  write_octal(header, 337, 0, 8)

  let checksum = 0
  for (const byte of header) {
    checksum += byte
  }
  write_text(header, 148, `${checksum.toString(8).padStart(6, '0')}\0 `, 8)

  return header
}

function pax_record(key: string, value: string): Uint8Array {
  const body = encoder.encode(`${key}=${value}\n`)
  let total_length = body.length + 2

  while (true) {
    const prefix = encoder.encode(`${total_length} `)
    if (prefix.length + body.length === total_length) {
      return concat_bytes([prefix, body])
    }
    total_length += 1
  }
}

function padding_length(size: number): number {
  return (BLOCK_SIZE - (size % BLOCK_SIZE)) % BLOCK_SIZE
}

function safe_header_name(name: string): string {
  const bytes = encoder.encode(name)
  if (bytes.length <= 100) {
    return name
  }
  return decoder.decode(bytes.subarray(0, 100))
}

export function create_tar(entries: TarEntry[]): Blob {
  const parts: BlobPart[] = []

  entries.forEach((entry, index) => {
    const pax_payload = concat_bytes([
      pax_record('path', entry.name),
      pax_record('mtime', String(Math.floor(entry.mtime))),
      pax_record('SCHILY.birthtime', String(Math.floor(entry.birth_time))),
      pax_record('LIBARCHIVE.creationtime', String(Math.floor(entry.birth_time))),
    ])

    const pax_header = make_header(
      `PaxHeaders/${index}`,
      pax_payload.length,
      entry.mtime,
      'x',
    )
    parts.push(pax_header, pax_payload)
    parts.push(new Uint8Array(padding_length(pax_payload.length)))

    const header_name = safe_header_name(entry.name)
    const file_header = make_header(
      header_name,
      entry.data.size,
      entry.mtime,
      '0',
    )
    parts.push(file_header, entry.data)
    parts.push(new Uint8Array(padding_length(entry.data.size)))
  })

  parts.push(new Uint8Array(BLOCK_SIZE * 2))
  return new Blob(parts, { type: 'application/x-tar' })
}
