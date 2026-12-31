import {
  PACK_FILE_BYTES,
  PACK_HEADER_BYTES,
  PACK_RECORD_HEADER_BYTES,
} from '../../shared/blob-pack'

const PACK_MAGIC = Buffer.from('MRPACK01', 'ascii')
const RECORD_MAGIC = Buffer.from('MREC', 'ascii')
export const PACK_FORMAT_VERSION = 1
export const RECORD_FORMAT_VERSION = 1

const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0x82f63b78 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

export function crc32c(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (const byte of bytes) {
    value = CRC32C_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8)
  }
  return (value ^ 0xffffffff) >>> 0
}

function uuid_bytes(id: string): Buffer {
  const hex = id.replaceAll('-', '')
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error(`非法 Pack ID: ${id}`)
  return Buffer.from(hex, 'hex')
}

function uuid_text(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export type PackHeader = {
  pack_id: string
  version: number
  header_bytes: number
  file_bytes: number
}

export function encode_pack_header(pack_id: string): Buffer {
  const buffer = Buffer.alloc(PACK_HEADER_BYTES)
  PACK_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(PACK_FORMAT_VERSION, 8)
  buffer.writeUInt16LE(PACK_HEADER_BYTES, 10)
  uuid_bytes(pack_id).copy(buffer, 12)
  buffer.writeBigUInt64LE(BigInt(PACK_FILE_BYTES), 28)
  buffer.writeUInt32LE(crc32c(buffer.subarray(0, 36)), 36)
  return buffer
}

export function decode_pack_header(buffer: Buffer, expected_pack_id: string): {
  header: PackHeader | null
  issues: string[]
} {
  const issues: string[] = []
  if (buffer.byteLength < PACK_HEADER_BYTES) return { header: null, issues: ['Pack 头不足'] }
  if (!buffer.subarray(0, 8).equals(PACK_MAGIC)) issues.push('Pack 魔数不匹配')
  const version = buffer.readUInt16LE(8)
  const header_bytes = buffer.readUInt16LE(10)
  const pack_id = uuid_text(buffer.subarray(12, 28))
  const file_bytes = Number(buffer.readBigUInt64LE(28))
  const stored_crc = buffer.readUInt32LE(36)
  if (crc32c(buffer.subarray(0, 36)) !== stored_crc) issues.push('Pack 头校验失败')
  if (version !== PACK_FORMAT_VERSION) issues.push(`不支持的 Pack 格式版本 ${version}`)
  if (header_bytes !== PACK_HEADER_BYTES) issues.push('Pack 头长度不匹配')
  if (pack_id !== expected_pack_id) issues.push('Pack ID 与文件名不一致')
  if (!Number.isSafeInteger(file_bytes) || file_bytes !== PACK_FILE_BYTES) issues.push('Pack 声明大小不一致')
  return { header: { pack_id, version, header_bytes, file_bytes }, issues }
}

export type RecordHeader = {
  version: number
  header_bytes: number
  blob_id: string
  payload_bytes: number
  record_bytes: number
}

export function encode_record_header(blob_id: string, payload_bytes: number): Buffer {
  if (!/^[0-9a-f]{64}$/.test(blob_id)) throw new Error(`非法 Blob ID: ${blob_id}`)
  const buffer = Buffer.alloc(PACK_RECORD_HEADER_BYTES)
  RECORD_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(RECORD_FORMAT_VERSION, 4)
  buffer.writeUInt16LE(PACK_RECORD_HEADER_BYTES, 6)
  Buffer.from(blob_id, 'hex').copy(buffer, 8)
  buffer.writeBigUInt64LE(BigInt(payload_bytes), 40)
  buffer.writeBigUInt64LE(BigInt(PACK_RECORD_HEADER_BYTES + payload_bytes), 48)
  buffer.writeUInt32LE(crc32c(buffer.subarray(0, 60)), 60)
  return buffer
}

export function record_length(payload_bytes: number): number {
  return PACK_RECORD_HEADER_BYTES + payload_bytes
}

export function decode_record_header(buffer: Buffer): {
  header: RecordHeader | null
  issues: string[]
} {
  const issues: string[] = []
  if (buffer.byteLength < PACK_RECORD_HEADER_BYTES) return { header: null, issues: ['记录头不足'] }
  if (!buffer.subarray(0, 4).equals(RECORD_MAGIC)) issues.push('记录魔数不匹配')
  const version = buffer.readUInt16LE(4)
  const header_bytes = buffer.readUInt16LE(6)
  const blob_id = Buffer.from(buffer.subarray(8, 40)).toString('hex')
  const payload_bytes = Number(buffer.readBigUInt64LE(40))
  const stored_record_bytes = Number(buffer.readBigUInt64LE(48))
  const stored_crc = buffer.readUInt32LE(60)
  if (crc32c(buffer.subarray(0, 60)) !== stored_crc) issues.push('记录头校验失败')
  if (version !== RECORD_FORMAT_VERSION) issues.push(`不支持的记录格式版本 ${version}`)
  if (header_bytes !== PACK_RECORD_HEADER_BYTES) issues.push('记录头长度不匹配')
  if (!Number.isSafeInteger(payload_bytes) || payload_bytes < 0) issues.push('payload 长度非法')
  if (!Number.isSafeInteger(stored_record_bytes) || stored_record_bytes !== header_bytes + payload_bytes) {
    issues.push('记录长度不匹配')
  }
  return { header: { version, header_bytes, blob_id, payload_bytes, record_bytes: stored_record_bytes }, issues }
}
