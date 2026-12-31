import { GC_SQL } from './gc/schema'
import { BLOB_STATS_SQL } from './gc/stats'
import { PACK_SCHEMA_SQL } from './pack/schema'
import { BLOB_INTEGRITY_SCHEMA_SQL } from './blob-integrity-schema'

export const V3_STORAGE_VERSION = 4 as const
export const V3_SCHEMA_VERSION = 8 as const

/**
 * v3 is a fresh storage format. `user_version` is the SQLite schema revision;
 * storage/version.json holds the storage-format version (3 was the blob-in-storage layout; 4 stores blobs via configured blob locations).
 */
const BLOBS_SQL = `
CREATE TABLE blobs (
  id TEXT PRIMARY KEY CHECK (length(id) = 64 AND id NOT GLOB '*[^0-9a-f]*'),
  size INTEGER NOT NULL CHECK (size >= 0),
  mime TEXT NOT NULL CHECK (length(mime) > 0),
  width INTEGER,
  height INTEGER,
  create_date INTEGER NOT NULL,
  CHECK ((width IS NULL) = (height IS NULL)),
  CHECK (width IS NULL OR width > 0),
  CHECK (height IS NULL OR height > 0)
) STRICT;

`

export const ITEMS_SQL = `
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('entity', 'image', 'file', 'tag', 'dir', 'doc')),
  kind TEXT,
  title TEXT NOT NULL,
  name_key TEXT,
  attributes TEXT NOT NULL CHECK (json_valid(attributes) AND json_type(attributes) = 'object'),
  parent_id INTEGER REFERENCES items(id),
  order_index INTEGER,
  blob_id TEXT REFERENCES blobs(id),
  release_date INTEGER,
  create_date INTEGER NOT NULL,
  update_date INTEGER NOT NULL,
  CHECK ((role = 'entity') = (kind IS NOT NULL)),
  CHECK ((role = 'tag') = (name_key IS NOT NULL)),
  CHECK ((role IN ('image', 'file')) = (blob_id IS NOT NULL)),
  CHECK (kind IS NULL OR (
    length(kind) BETWEEN 1 AND 64
    AND kind GLOB '[a-z]*'
    AND kind NOT GLOB '*[^a-z0-9._-]*'
  )),
  CHECK ((parent_id IS NULL) = (order_index IS NULL)),
  CHECK (order_index IS NULL OR order_index >= 0),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (role <> 'doc' OR parent_id IS NOT NULL),
  CHECK (role NOT IN ('dir', 'doc') OR length(trim(title)) > 0),
  CHECK (role <> 'tag' OR (
    parent_id IS NULL AND order_index IS NULL
    AND length(title) > 0
    AND json_type(attributes, '$.reference_count') = 'integer'
    AND json_extract(attributes, '$.reference_count') >= 0
  ))
) STRICT;

CREATE INDEX items_parent_order ON items(parent_id, order_index, id);
CREATE UNIQUE INDEX items_sibling_order ON items(parent_id, order_index) WHERE parent_id IS NOT NULL;
CREATE INDEX items_kind ON items(kind) WHERE kind IS NOT NULL;

CREATE UNIQUE INDEX items_tag_name_key ON items(name_key) WHERE role = 'tag';
CREATE UNIQUE INDEX items_document_root ON items(role) WHERE role = 'dir' AND parent_id IS NULL;
`

const RELATIONS_SQL = `
CREATE TABLE item_tags (
  item_id INTEGER NOT NULL REFERENCES items(id),
  tag_id INTEGER NOT NULL REFERENCES items(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (item_id, tag_id),
  UNIQUE (item_id, position)
) STRICT;

CREATE INDEX item_tags_by_tag ON item_tags(tag_id, item_id);

CREATE TRIGGER item_tags_tag_role_insert
BEFORE INSERT ON item_tags
BEGIN
  SELECT CASE WHEN (SELECT role FROM items WHERE id = NEW.tag_id) IS NOT 'tag'
    THEN RAISE(ABORT, 'item_tags.tag_id must reference a tag item') END;
  SELECT CASE WHEN (SELECT role FROM items WHERE id = NEW.item_id) = 'tag'
    THEN RAISE(ABORT, 'a tag item cannot carry tags') END;
END;

CREATE TRIGGER item_tags_tag_role_update
BEFORE UPDATE ON item_tags
BEGIN
  SELECT CASE WHEN (SELECT role FROM items WHERE id = NEW.tag_id) IS NOT 'tag'
    THEN RAISE(ABORT, 'item_tags.tag_id must reference a tag item') END;
  SELECT CASE WHEN (SELECT role FROM items WHERE id = NEW.item_id) = 'tag'
    THEN RAISE(ABORT, 'a tag item cannot carry tags') END;
END;

CREATE TRIGGER item_tags_reference_count_insert
AFTER INSERT ON item_tags
BEGIN
  UPDATE items
  SET attributes = json_set(
    attributes,
    '$.reference_count',
    COALESCE(json_extract(attributes, '$.reference_count'), 0) + 1
  )
  WHERE id = NEW.tag_id AND role = 'tag';
END;

CREATE TRIGGER item_tags_reference_count_delete
AFTER DELETE ON item_tags
BEGIN
  UPDATE items
  SET attributes = json_set(
    attributes,
    '$.reference_count',
    MAX(COALESCE(json_extract(attributes, '$.reference_count'), 0) - 1, 0)
  )
  WHERE id = OLD.tag_id AND role = 'tag';
END;

CREATE TRIGGER item_tags_reference_count_update
AFTER UPDATE OF tag_id ON item_tags
WHEN OLD.tag_id <> NEW.tag_id
BEGIN
  UPDATE items
  SET attributes = json_set(
    attributes,
    '$.reference_count',
    MAX(COALESCE(json_extract(attributes, '$.reference_count'), 0) - 1, 0)
  )
  WHERE id = OLD.tag_id AND role = 'tag';
  UPDATE items
  SET attributes = json_set(
    attributes,
    '$.reference_count',
    COALESCE(json_extract(attributes, '$.reference_count'), 0) + 1
  )
  WHERE id = NEW.tag_id AND role = 'tag';
END;

CREATE TABLE item_thumbnails (
  image_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  size INTEGER NOT NULL CHECK (size IN (96, 384, 800, 1440)),
  blob_id TEXT NOT NULL REFERENCES blobs(id),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  create_date INTEGER NOT NULL,
  PRIMARY KEY (image_id, size)
) STRICT;

`

export const IMAGE_TRIGGERS_SQL = `
CREATE TRIGGER items_image_blob_insert
BEFORE INSERT ON items
WHEN NEW.role = 'image'
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM blobs b
    WHERE b.id = NEW.blob_id
      AND b.mime LIKE 'image/%'
      AND b.width IS NOT NULL
      AND b.height IS NOT NULL
  ) THEN RAISE(ABORT, 'image item requires an image blob with dimensions') END;
END;

CREATE TRIGGER items_image_blob_update
BEFORE UPDATE OF role, blob_id ON items
WHEN NEW.role = 'image'
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM blobs b
    WHERE b.id = NEW.blob_id
      AND b.mime LIKE 'image/%'
      AND b.width IS NOT NULL
      AND b.height IS NOT NULL
  ) THEN RAISE(ABORT, 'image item requires an image blob with dimensions') END;
END;

`

const THUMBNAIL_TRIGGER_SQL = `
CREATE TRIGGER item_thumbnails_image_only
BEFORE INSERT ON item_thumbnails
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM items WHERE id = NEW.image_id AND role = 'image'
  ) THEN RAISE(ABORT, 'thumbnail image_id must reference an image item') END;
END;
`

// contentless_delete keeps only the index. Always replace both columns together.
function index_text(event: 'INSERT' | 'UPDATE OF content' | 'DELETE', row: 'NEW' | 'OLD') {
  return `
    CREATE TRIGGER text_index_${event.split(' ')[0]} AFTER ${event} ON item_texts
    BEGIN
      INSERT OR REPLACE INTO item_fts(rowid, title, content)
        SELECT id, title, ${row === 'OLD' ? "''" : 'NEW.content'} FROM items
        WHERE id = ${row}.item_id AND role <> 'tag';
    END;`
}

export const TEXT_SQL = `
CREATE TABLE item_texts (
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  revision TEXT NOT NULL
) STRICT;

CREATE VIRTUAL TABLE item_fts USING fts5(
  title, content, tokenize='trigram', content='', contentless_delete=1
);
CREATE TRIGGER items_index_insert AFTER INSERT ON items WHEN NEW.role <> 'tag'
BEGIN
  INSERT INTO item_fts(rowid, title, content) VALUES (NEW.id, NEW.title, '');
END;
CREATE TRIGGER items_index_title AFTER UPDATE OF title ON items
WHEN NEW.role <> 'tag' AND OLD.title <> NEW.title
BEGIN
  INSERT OR REPLACE INTO item_fts(rowid, title, content)
    VALUES (NEW.id, NEW.title, COALESCE((SELECT content FROM item_texts WHERE item_id = NEW.id), ''));
END;
CREATE TRIGGER items_index_delete AFTER DELETE ON items WHEN OLD.role <> 'tag'
BEGIN
  DELETE FROM item_fts WHERE rowid = OLD.id;
END;
${index_text('INSERT', 'NEW')}
${index_text('UPDATE OF content', 'NEW')}
${index_text('DELETE', 'OLD')}

CREATE TRIGGER document_root_tag_only BEFORE INSERT ON item_tags
WHEN (SELECT name_key FROM items WHERE id = NEW.tag_id) = 'sys/document/root'
 AND NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id AND role = 'dir' AND parent_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'sys/document/root 仅供文档根目录使用');
END;
`

export const V3_SCHEMA_SQL = [
  BLOBS_SQL, ITEMS_SQL, RELATIONS_SQL, IMAGE_TRIGGERS_SQL, THUMBNAIL_TRIGGER_SQL, TEXT_SQL, GC_SQL,
  BLOB_STATS_SQL, PACK_SCHEMA_SQL, BLOB_INTEGRITY_SCHEMA_SQL,
].join('\n')
