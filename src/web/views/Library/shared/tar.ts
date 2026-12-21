const BLOCK_SIZE = 512
const TAR_NAME_OFFSET = 0
const TAR_NAME_LENGTH = 100
const TAR_MODE_OFFSET = 100
const TAR_MODE_LENGTH = 8
const TAR_UID_OFFSET = 108
const TAR_UID_LENGTH = 8
const TAR_GID_OFFSET = 116
const TAR_GID_LENGTH = 8
const TAR_SIZE_OFFSET = 124
const TAR_SIZE_LENGTH = 12
const TAR_MTIME_OFFSET = 136
const TAR_MTIME_LENGTH = 12
const TAR_CHECKSUM_OFFSET = 148
const TAR_CHECKSUM_LENGTH = 8
const TAR_TYPEFLAG_OFFSET = 156
const TAR_TYPEFLAG_LENGTH = 1
const TAR_MAGIC_OFFSET = 257
const TAR_MAGIC_LENGTH = 6
const TAR_VERSION_OFFSET = 263
const TAR_VERSION_LENGTH = 2
const TAR_UNAME_OFFSET = 265
const TAR_UNAME_LENGTH = 32
const TAR_GNAME_OFFSET = 297
const TAR_GNAME_LENGTH = 32
const TAR_DEVMAJOR_OFFSET = 329
const TAR_DEVMAJOR_LENGTH = 8
const TAR_DEVMINOR_OFFSET = 337
const TAR_DEVMINOR_LENGTH = 8
const TAR_DEFAULT_FILE_MODE = 0o644
const TAR_DEFAULT_DIRECTORY_MODE = 0o755
const TAR_SPACE_BYTE = 0x20
const TAR_OCTAL_RADIX = 8
const TAR_CHECKSUM_TRAILER_LENGTH = 2
const TAR_EOF_BLOCK_COUNT = 2
const PAX_RECORD_BASE_OVERHEAD = 2
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type TarEntry = {
  name: string
  data: Blob
  birth_time: number
  mtime: number
  kind?: 'file' | 'directory'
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
  const text = value.toString(TAR_OCTAL_RADIX).padStart(length - 1, '0')
  write_text(target, offset, `${text}\0`, length)
}

function make_header(
  name: string,
  size: number,
  mtime: number,
  typeflag: '0' | '5' | 'x',
  mode: number = TAR_DEFAULT_FILE_MODE,
): Uint8Array {
  const header = new Uint8Array(BLOCK_SIZE)

  write_text(header, TAR_NAME_OFFSET, name, TAR_NAME_LENGTH)
  write_octal(header, TAR_MODE_OFFSET, mode, TAR_MODE_LENGTH)
  write_octal(header, TAR_UID_OFFSET, 0, TAR_UID_LENGTH)
  write_octal(header, TAR_GID_OFFSET, 0, TAR_GID_LENGTH)
  write_octal(header, TAR_SIZE_OFFSET, size, TAR_SIZE_LENGTH)
  write_octal(header, TAR_MTIME_OFFSET, mtime, TAR_MTIME_LENGTH)
  header.fill(TAR_SPACE_BYTE, TAR_CHECKSUM_OFFSET, TAR_TYPEFLAG_OFFSET)
  write_text(header, TAR_TYPEFLAG_OFFSET, typeflag, TAR_TYPEFLAG_LENGTH)
  write_text(header, TAR_MAGIC_OFFSET, 'ustar\0', TAR_MAGIC_LENGTH)
  write_text(header, TAR_VERSION_OFFSET, '00', TAR_VERSION_LENGTH)
  write_text(header, TAR_UNAME_OFFSET, 'root', TAR_UNAME_LENGTH)
  write_text(header, TAR_GNAME_OFFSET, 'root', TAR_GNAME_LENGTH)
  write_octal(header, TAR_DEVMAJOR_OFFSET, 0, TAR_DEVMAJOR_LENGTH)
  write_octal(header, TAR_DEVMINOR_OFFSET, 0, TAR_DEVMINOR_LENGTH)

  let checksum = 0
  for (const byte of header) {
    checksum += byte
  }
  write_text(
    header,
    TAR_CHECKSUM_OFFSET,
    `${checksum.toString(TAR_OCTAL_RADIX).padStart(
      TAR_CHECKSUM_LENGTH - TAR_CHECKSUM_TRAILER_LENGTH,
      '0',
    )}\0 `,
    TAR_CHECKSUM_LENGTH,
  )

  return header
}

function pax_record(key: string, value: string): Uint8Array {
  const body = encoder.encode(`${key}=${value}\n`)
  let total_length = body.length + PAX_RECORD_BASE_OVERHEAD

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
  if (bytes.length <= TAR_NAME_LENGTH) {
    return name
  }
  return decoder.decode(bytes.subarray(0, TAR_NAME_LENGTH))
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
    parts.push(pax_header as BlobPart, pax_payload as BlobPart)
    parts.push(new Uint8Array(padding_length(pax_payload.length)))

    const header_name = safe_header_name(entry.name)
    const is_directory = entry.kind === 'directory'
    const file_header = make_header(
      header_name,
      entry.data.size,
      entry.mtime,
      is_directory ? '5' : '0',
      is_directory ? TAR_DEFAULT_DIRECTORY_MODE : TAR_DEFAULT_FILE_MODE,
    )
    parts.push(file_header as BlobPart, entry.data as BlobPart)
    parts.push(new Uint8Array(padding_length(entry.data.size)))
  })

  parts.push(new Uint8Array(BLOCK_SIZE * TAR_EOF_BLOCK_COUNT))
  return new Blob(parts, { type: 'application/x-tar' })
}
