export const BLOB_INTEGRITY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS blob_integrity_incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  detected_at INTEGER NOT NULL,
  resolved_at INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('pack-header', 'record-header', 'payload-hash', 'loose-hash')),
  source TEXT NOT NULL,
  pack_id TEXT,
  blob_id TEXT,
  purpose TEXT,
  path TEXT,
  message TEXT NOT NULL,
  detail TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS blob_integrity_incidents_by_pack
  ON blob_integrity_incidents(pack_id, resolved_at, id);
CREATE INDEX IF NOT EXISTS blob_integrity_incidents_by_time
  ON blob_integrity_incidents(detected_at DESC, id DESC);
`
