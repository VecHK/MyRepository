const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g
const TRAILING_DOTS_AND_SPACES = /[. ]+$/g
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function sanitize_filename_part(title: string): string {
  const name = title
    .replace(INVALID_FILENAME_CHARS, '')
    .trim()
    .replace(TRAILING_DOTS_AND_SPACES, '')

  if (
    name === '' ||
    name === '.' ||
    name === '..' ||
    WINDOWS_RESERVED_NAME.test(name)
  ) {
    return ''
  }
  return name
}

export function file_id_extension(file_id: string): string {
  const base_name = file_id.split('/').pop() ?? ''
  const dot_index = base_name.lastIndexOf('.')
  if (dot_index <= 0 || dot_index === base_name.length - 1) {
    return ''
  }
  const extension = base_name.slice(dot_index + 1)
  return /^[a-zA-Z0-9]+$/.test(extension) ? extension : ''
}

function with_extension(name: string, extension: string): string {
  return extension === '' ? name : `${name}.${extension}`
}

function strip_matching_extension(name: string, extension: string): string {
  if (extension === '') {
    return name
  }
  const suffix = `.${extension}`.toLowerCase()
  return name.toLowerCase().endsWith(suffix)
    ? name.slice(0, -suffix.length)
    : name
}

function base_name_for_extension(title: string, extension: string): string {
  const sanitized = sanitize_filename_part(title) || 'untitled'
  return strip_matching_extension(sanitized, extension) || 'untitled'
}

export function make_file_name(title: string, file_id: string): string {
  const extension = file_id_extension(file_id)
  return with_extension(base_name_for_extension(title, extension), extension)
}

export function make_unique_file_name(
  title: string,
  file_id: string,
  used_names: Set<string>,
): string {
  const extension = file_id_extension(file_id)
  const base_name = base_name_for_extension(title, extension)

  let index = 0
  while (true) {
    const suffix = index === 0 ? '' : `(${index})`
    const candidate = with_extension(`${base_name}${suffix}`, extension)
    const key = candidate.toLowerCase()
    if (!used_names.has(key)) {
      used_names.add(key)
      return candidate
    }
    index += 1
  }
}

export function make_tar_name(title: string): string {
  const base_name = sanitize_filename_part(title) || 'untitled'
  return `${base_name}.repo.tar`
}

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/tiff': 'tiff',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'application/json': 'json',
  'application/zip': 'zip',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
}

/**
 * Blob ids are SHA-256 hex and carry no extension. Use the blob's MIME type to
 * keep downloaded files openable; unknown MIME types stay extension-less.
 */
export function blob_file_extension(mime: string | null | undefined): string {
  if (typeof mime !== 'string') {
    return ''
  }
  return MIME_EXTENSIONS[mime.toLowerCase()] ?? ''
}
