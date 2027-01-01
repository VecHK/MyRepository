import { PACK_FILE_BYTES, PACK_HEADER_BYTES, PACK_RECORD_HEADER_BYTES } from '../../shared/blob-pack'
import { PACK_MOVE_SQL } from './move-schema'

/** SQLite objects for the fixed-size Pack container and runtime preferences. */
export const PACK_GC_TRIGGERS = ['gc_pack_reset', 'blob_pack_stats_candidate_clear'] as const

export const PACK_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS blob_packs (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  format_version INTEGER NOT NULL,
  size INTEGER NOT NULL CHECK (size = ${PACK_FILE_BYTES}),
  create_date INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS blob_packs_by_purpose ON blob_packs(purpose, create_date, id);

CREATE TABLE IF NOT EXISTS blob_pack_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_id TEXT NOT NULL REFERENCES blob_packs(id),
  blob_id TEXT NOT NULL REFERENCES blobs(id),
  record_offset INTEGER NOT NULL CHECK (record_offset >= ${PACK_HEADER_BYTES}),
  record_length INTEGER NOT NULL CHECK (record_length > 0),
  payload_offset INTEGER NOT NULL,
  payload_length INTEGER NOT NULL CHECK (payload_length >= 0),
  create_date INTEGER NOT NULL,
  UNIQUE(pack_id, record_offset),
  CHECK (payload_offset = record_offset + ${PACK_RECORD_HEADER_BYTES}),
  CHECK (record_length = payload_length + ${PACK_RECORD_HEADER_BYTES}),
  CHECK (record_offset + record_length <= ${PACK_FILE_BYTES})
) STRICT;
CREATE INDEX IF NOT EXISTS blob_pack_entries_by_blob ON blob_pack_entries(blob_id, id);
CREATE INDEX IF NOT EXISTS blob_pack_entries_by_pack ON blob_pack_entries(pack_id, record_offset);

CREATE TABLE IF NOT EXISTS blob_pack_available_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_id TEXT NOT NULL REFERENCES blob_packs(id),
  offset INTEGER NOT NULL CHECK (offset >= ${PACK_HEADER_BYTES}),
  length INTEGER NOT NULL CHECK (length > 0),
  UNIQUE(pack_id, offset),
  CHECK (offset + length <= ${PACK_FILE_BYTES})
) STRICT;
CREATE INDEX IF NOT EXISTS blob_pack_available_by_pack ON blob_pack_available_segments(pack_id, offset);

CREATE TABLE IF NOT EXISTS blob_pack_retired_segments (
  location_id INTEGER PRIMARY KEY,
  pack_id TEXT NOT NULL REFERENCES blob_packs(id),
  offset INTEGER NOT NULL CHECK (offset >= ${PACK_HEADER_BYTES}),
  length INTEGER NOT NULL CHECK (length > 0),
  UNIQUE(pack_id, offset),
  CHECK (offset + length <= ${PACK_FILE_BYTES})
) STRICT;

${PACK_MOVE_SQL}
CREATE TABLE IF NOT EXISTS blob_pack_deletions (
  pack_id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  committed INTEGER NOT NULL CHECK (committed IN (0, 1))
) STRICT;

CREATE TABLE IF NOT EXISTS blob_pack_check_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  checked_at INTEGER,
  packs INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  files INTEGER NOT NULL DEFAULT 0,
  issues INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  report TEXT NOT NULL DEFAULT '[]'
) STRICT;
INSERT OR IGNORE INTO blob_pack_check_state(id) VALUES(1);

CREATE TABLE IF NOT EXISTS blob_pack_gc_files (
  pack_id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  registered INTEGER NOT NULL,
  present INTEGER NOT NULL,
  size INTEGER NOT NULL,
  signature TEXT NOT NULL,
  issue TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS blob_pack_gc_entries (
  location_id INTEGER PRIMARY KEY,
  pack_id TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  record_length INTEGER NOT NULL,
  payload_length INTEGER NOT NULL,
  issue TEXT,
  candidate TEXT UNIQUE
) STRICT;
CREATE INDEX IF NOT EXISTS pack_gc_entries_by_blob ON blob_pack_gc_entries(blob_id);
CREATE INDEX IF NOT EXISTS pack_gc_entries_by_pack ON blob_pack_gc_entries(pack_id);

CREATE TRIGGER IF NOT EXISTS gc_pack_reset AFTER DELETE ON blob_unreferenced
BEGIN
  UPDATE blob_pack_gc_entries SET candidate = NULL WHERE blob_id = OLD.blob_id;
END;

CREATE TRIGGER IF NOT EXISTS blob_pack_stats_candidate_clear
AFTER UPDATE OF candidate ON blob_pack_gc_entries
WHEN OLD.candidate IS NOT NULL AND NEW.candidate IS NULL
BEGIN
  UPDATE blob_stats
  SET unused_count = unused_count - 1,
      unused_bytes = unused_bytes - OLD.payload_length
  WHERE id = 1;
END;

CREATE VIEW IF NOT EXISTS blob_gc_locations AS
  SELECT
    'loose' AS kind,
    f.root AS location_key,
    f.root AS root,
    f.purpose AS purpose,
    f.blob_id AS blob_id,
    f.size AS size,
    f.signature AS signature,
    f.issue AS issue,
    f.candidate AS candidate,
    NULL AS pack_id,
    NULL AS location_id,
    NULL AS record_length
  FROM blob_gc_files f
  UNION ALL
  SELECT
    'pack' AS kind,
    e.pack_id || ':' || e.location_id AS location_key,
    '' AS root,
    e.purpose AS purpose,
    e.blob_id AS blob_id,
    e.payload_length AS size,
    '' AS signature,
    e.issue AS issue,
    e.candidate AS candidate,
    e.pack_id AS pack_id,
    e.location_id AS location_id,
    e.record_length AS record_length
  FROM blob_pack_gc_entries e;
`
