export type ImportMediaKind =
  | 'ebook'
  | 'picture'
  | 'video'
  | 'audio'
  | 'text'
  | 'archive_file'

export const IMPORT_MEDIA_TAG_NAMES: Record<ImportMediaKind, string> = {
  ebook: 'media/ebook',
  picture: 'media/picture',
  video: 'media/video',
  audio: 'media/audio',
  text: 'media/text',
  archive_file: 'media/archive_file',
}

const EBOOK_CONTENT_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/epub+zip',
  'application/vnd.amazon.ebook',
  'application/vnd.amazon.mobi8-ebook',
  'application/x-mobipocket-ebook',
  'application/x-fictionbook+xml',
  'application/x-fictionbook',
  'image/vnd.djvu',
  'image/x-djvu',
  'application/vnd.comicbook+zip',
  'application/vnd.comicbook-rar',
  'application/x-cbz',
  'application/x-cbr',
  'application/x-cb7',
  'application/x-ms-reader',
  'application/x-sony-bbeb',
  'application/vnd.ms-xpsdocument',
  'application/oxps',
])

const ARCHIVE_CONTENT_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'application/vnd.rar',
  'application/x-rar-compressed',
  'application/x-rar',
  'application/x-7z-compressed',
  'application/x-tar',
  'application/x-gtar',
  'application/x-ustar',
  'application/x-compressed-tar',
  'application/gzip',
  'application/x-gzip',
  'application/x-bzip',
  'application/x-bzip2',
  'application/x-xz',
  'application/x-lzma',
  'application/x-lzip',
  'application/x-lz4',
  'application/x-lzop',
  'application/zstd',
  'application/x-zstd',
  'application/x-compress',
  'application/x-cpio',
  'application/x-bcpio',
  'application/x-sv4cpio',
  'application/x-archive',
  'application/x-freearc',
  'application/x-arj',
  'application/x-ace-compressed',
  'application/x-lzh-compressed',
  'application/vnd.ms-cab-compressed',
  'application/x-cab-compressed',
  'application/x-xar',
  'application/java-archive',
  'application/vnd.android.package-archive',
  'application/x-rpm',
  'application/x-redhat-package-manager',
  'application/vnd.debian.binary-package',
  'application/x-debian-package',
  'application/x-apple-diskimage',
  'application/x-iso9660-image',
  'application/x-stuffit',
  'application/x-stuffitx',
])

function normalize_content_type(content_type: string): string {
  return content_type.split(';', 1)[0].trim().toLowerCase()
}

export function getImportMediaKind(content_type: string): ImportMediaKind | null {
  const normalized = normalize_content_type(content_type)
  if (normalized.length === 0 || normalized === 'application/octet-stream') {
    return null
  }
  if (EBOOK_CONTENT_TYPES.has(normalized)) {
    return 'ebook'
  }
  if (normalized.startsWith('image/')) {
    return 'picture'
  }
  if (normalized.startsWith('video/')) {
    return 'video'
  }
  if (normalized.startsWith('audio/')) {
    return 'audio'
  }
  if (normalized.startsWith('text/')) {
    return 'text'
  }
  if (ARCHIVE_CONTENT_TYPES.has(normalized)) {
    return 'archive_file'
  }
  return null
}

export function getImportMediaTagName(content_type: string): string | null {
  const kind = getImportMediaKind(content_type)
  return kind === null ? null : IMPORT_MEDIA_TAG_NAMES[kind]
}
