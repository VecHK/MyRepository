export const V3_STORAGE_VERSION = 3 as const
export const V3_SCHEMA_VERSION = 1 as const

/**
 * v3 is a fresh storage format. `user_version` is the SQLite schema revision;
 * storage/version.json holds the storage-format version (always 3 for now).
 */
export const V3_SCHEMA_SQL = `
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

CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('entity', 'image', 'file')),
  kind TEXT,
  title TEXT NOT NULL,
  attributes TEXT NOT NULL CHECK (json_valid(attributes) AND json_type(attributes) = 'object'),
  parent_id INTEGER REFERENCES items(id),
  order_index INTEGER,
  blob_id TEXT REFERENCES blobs(id),
  release_date INTEGER,
  create_date INTEGER NOT NULL,
  update_date INTEGER NOT NULL,
  CHECK ((role = 'entity') = (kind IS NOT NULL)),
  CHECK ((role IN ('image', 'file')) = (blob_id IS NOT NULL)),
  CHECK (kind IS NULL OR (
    length(kind) BETWEEN 1 AND 64
    AND kind GLOB '[a-z]*'
    AND kind NOT GLOB '*[^a-z0-9._-]*'
  )),
  CHECK ((parent_id IS NULL) = (order_index IS NULL)),
  CHECK (order_index IS NULL OR order_index >= 0),
  CHECK (parent_id IS NULL OR parent_id <> id)
) STRICT;

CREATE INDEX items_parent_order ON items(parent_id, order_index, id);
CREATE UNIQUE INDEX items_sibling_order ON items(parent_id, order_index) WHERE parent_id IS NOT NULL;

CREATE TABLE tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) > 0),
  name_key TEXT NOT NULL UNIQUE CHECK (length(name_key) > 0),
  attributes TEXT NOT NULL CHECK (json_valid(attributes) AND json_type(attributes) = 'object')
) STRICT;

CREATE TABLE item_tags (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (item_id, tag_id),
  UNIQUE (item_id, position)
) STRICT;

CREATE INDEX item_tags_by_tag ON item_tags(tag_id, item_id);

CREATE TABLE item_thumbnails (
  image_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  size INTEGER NOT NULL CHECK (size IN (96, 384, 800, 1440)),
  blob_id TEXT NOT NULL REFERENCES blobs(id),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  create_date INTEGER NOT NULL,
  PRIMARY KEY (image_id, size)
) STRICT;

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

CREATE TRIGGER item_thumbnails_image_only
BEFORE INSERT ON item_thumbnails
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM items WHERE id = NEW.image_id AND role = 'image'
  ) THEN RAISE(ABORT, 'thumbnail image_id must reference an image item') END;
END;
`
