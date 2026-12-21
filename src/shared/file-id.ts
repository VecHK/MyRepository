export type FileID = string & { __TYPE__: 'FileID' }

function valid_file_number(file_number: number): string | null {
  if (!Number.isSafeInteger(file_number)) return 'file_number 需要是合法的整数'
  if (file_number < 0) return 'file_number 不能小于0'
  return null
}

function is_valid_file_format(format: string): boolean {
  return format.length === 0 || /^[a-zA-Z0-9]+$/.test(format)
}

/** The legacy export path still uses numeric FileIDs; v3 blobs use SHA-256 ids. */
export function constructFileID(num: number, format: string = ''): FileID {
  const error = valid_file_number(num)
  if (error !== null) throw Error(error)
  if (!is_valid_file_format(format)) throw Error(`并不接受你所提供的format: ${format}`)
  return (format.length ? `${num}.${format}` : `${num}`) as FileID
}
