import {
  getImportMediaKind,
  getImportMediaTagName,
} from '../../src/web/views/Import/import-media-type'

test.each([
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
])('ebook Content-Type %s maps to media/ebook', content_type => {
  expect(getImportMediaKind(content_type)).toBe('ebook')
  expect(getImportMediaTagName(content_type)).toBe('media/ebook')
})

test.each([
  ['image/png', 'picture'],
  ['image/svg+xml', 'picture'],
  ['video/mp4', 'video'],
  ['audio/mpeg', 'audio'],
  ['text/plain', 'text'],
  ['text/markdown', 'text'],
])('top-level MIME %s maps to %s', (content_type, kind) => {
  expect(getImportMediaKind(content_type)).toBe(kind)
})

test.each([
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.rar',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/x-tar',
  'application/gzip',
  'application/x-gzip',
  'application/x-bzip2',
  'application/x-xz',
  'application/x-lzma',
  'application/x-lz4',
  'application/zstd',
  'application/x-compress',
  'application/x-cpio',
  'application/x-archive',
  'application/x-lzh-compressed',
  'application/vnd.ms-cab-compressed',
  'application/java-archive',
  'application/vnd.android.package-archive',
  'application/vnd.debian.binary-package',
  'application/x-rpm',
  'application/x-apple-diskimage',
  'application/x-iso9660-image',
  'application/x-stuffit',
])('archive Content-Type %s maps to media/archive_file', content_type => {
  expect(getImportMediaKind(content_type)).toBe('archive_file')
  expect(getImportMediaTagName(content_type)).toBe('media/archive_file')
})

test('ebook classification wins over the generic image prefix', () => {
  expect(getImportMediaKind('image/vnd.djvu')).toBe('ebook')
  expect(getImportMediaKind('image/x-djvu')).toBe('ebook')
})

test('normalizes MIME case and ignores content-type parameters', () => {
  expect(getImportMediaKind('IMAGE/PNG')).toBe('picture')
  expect(getImportMediaKind(' application/pdf ; charset=binary')).toBe('ebook')
})

test('empty, octet-stream, and unknown MIME types add no media tag', () => {
  expect(getImportMediaKind('')).toBeNull()
  expect(getImportMediaKind('application/octet-stream')).toBeNull()
  expect(getImportMediaKind('application/json')).toBeNull()
  expect(getImportMediaKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBeNull()
  expect(getImportMediaTagName('')).toBeNull()
})
