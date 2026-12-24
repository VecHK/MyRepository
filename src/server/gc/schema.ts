// Changes to structured references mark only the affected hash. Text references
// are extracted from the latest values before the writer commits.
function referenceTriggers(table: string) {
  return `
    CREATE TRIGGER gc_${table}_insert AFTER INSERT ON ${table} WHEN NEW.blob_id IS NOT NULL BEGIN
      DELETE FROM blob_unreferenced WHERE blob_id = NEW.blob_id;
    END;
    CREATE TRIGGER gc_${table}_delete AFTER DELETE ON ${table} WHEN OLD.blob_id IS NOT NULL BEGIN
      INSERT OR IGNORE INTO blob_changed VALUES (OLD.blob_id);
    END;
    CREATE TRIGGER gc_${table}_update AFTER UPDATE OF blob_id ON ${table}
      WHEN NEW.blob_id IS NOT OLD.blob_id BEGIN
      INSERT OR IGNORE INTO blob_changed SELECT OLD.blob_id WHERE OLD.blob_id IS NOT NULL;
      DELETE FROM blob_unreferenced WHERE blob_id = NEW.blob_id;
    END;`
}

export const GC_SQL = `
CREATE INDEX items_by_blob ON items(blob_id) WHERE blob_id IS NOT NULL;
CREATE INDEX thumbnails_by_blob ON item_thumbnails(blob_id);
CREATE TABLE blob_references (
  blob_id TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK(source IN ('attributes','document')),
  PRIMARY KEY(blob_id, item_id, source)
) STRICT;
CREATE INDEX blob_references_by_item ON blob_references(item_id, source);
CREATE VIEW blob_uses AS
  SELECT blob_id, id AS item_id, 'original' AS source FROM items WHERE blob_id IS NOT NULL
  UNION ALL SELECT blob_id, image_id, 'thumbnail' FROM item_thumbnails
  UNION ALL SELECT blob_id, item_id, source FROM blob_references;
CREATE TABLE blob_dirty (
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  attributes INTEGER NOT NULL DEFAULT 0, document INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE blob_changed (blob_id TEXT PRIMARY KEY) STRICT;
CREATE TABLE blob_unreferenced (blob_id TEXT PRIMARY KEY, since INTEGER NOT NULL) STRICT;
CREATE TABLE blob_gc_files (
  root TEXT NOT NULL, purpose TEXT NOT NULL, blob_id TEXT NOT NULL, signature TEXT NOT NULL,
  size INTEGER NOT NULL, issue TEXT, candidate TEXT UNIQUE, PRIMARY KEY(root,blob_id)
) STRICT;
CREATE INDEX gc_files_hash ON blob_gc_files(blob_id);
CREATE TABLE blob_gc_state (
  id INTEGER PRIMARY KEY CHECK(id=1), scan TEXT NOT NULL DEFAULT '', scanned_at INTEGER,
  roots TEXT NOT NULL DEFAULT '[]', error TEXT, ready INTEGER NOT NULL DEFAULT 1
) STRICT;
INSERT INTO blob_gc_state(id) VALUES(1);
CREATE TABLE blob_gc_history (
  id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, mode TEXT NOT NULL, finished_at INTEGER,
  removed INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE blob_gc_pending (
  candidate TEXT PRIMARY KEY, root TEXT NOT NULL, blob_id TEXT NOT NULL, size INTEGER NOT NULL,
  job INTEGER NOT NULL REFERENCES blob_gc_history(id), committed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TRIGGER gc_reset AFTER DELETE ON blob_unreferenced BEGIN
  UPDATE blob_gc_files SET candidate=NULL WHERE blob_id=OLD.blob_id;
END;
CREATE TRIGGER gc_blobs_insert AFTER INSERT ON blobs BEGIN
  INSERT OR IGNORE INTO blob_changed VALUES (NEW.id);
END;
${referenceTriggers('items')}
${referenceTriggers('item_thumbnails')}
${referenceTriggers('blob_references')}
CREATE TRIGGER gc_attributes_insert AFTER INSERT ON items WHEN NEW.attributes <> '{}' BEGIN
  INSERT INTO blob_dirty(item_id,attributes) VALUES (NEW.id,1) ON CONFLICT DO UPDATE SET attributes=1;
END;
CREATE TRIGGER gc_attributes_update AFTER UPDATE OF attributes ON items WHEN OLD.attributes <> NEW.attributes BEGIN
  INSERT INTO blob_dirty(item_id,attributes) VALUES (NEW.id,1) ON CONFLICT DO UPDATE SET attributes=1;
END;
CREATE TRIGGER gc_content_insert AFTER INSERT ON item_texts BEGIN
  INSERT INTO blob_dirty(item_id,document) VALUES (NEW.item_id,1) ON CONFLICT DO UPDATE SET document=1;
END;
CREATE TRIGGER gc_content_update AFTER UPDATE OF content ON item_texts WHEN OLD.content <> NEW.content BEGIN
  INSERT INTO blob_dirty(item_id,document) VALUES (NEW.item_id,1) ON CONFLICT DO UPDATE SET document=1;
END;
CREATE TRIGGER gc_content_delete AFTER DELETE ON item_texts BEGIN
  DELETE FROM blob_references WHERE item_id=OLD.item_id AND source='document';
END;
`

export const GC_TRIGGERS = Array.from(GC_SQL.matchAll(/CREATE TRIGGER (\w+)/g), match => match[1])
