import type { V3Database } from '../db'

export const BLOB_STATS_TABLE_SQL = `
CREATE TABLE blob_stats (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  registered_count INTEGER NOT NULL CHECK(registered_count >= 0),
  registered_bytes INTEGER NOT NULL CHECK(registered_bytes >= 0),
  file_count INTEGER NOT NULL CHECK(file_count >= 0),
  file_bytes INTEGER NOT NULL CHECK(file_bytes >= 0),
  unused_count INTEGER NOT NULL CHECK(unused_count >= 0),
  unused_bytes INTEGER NOT NULL CHECK(unused_bytes >= 0),
  issue_count INTEGER NOT NULL CHECK(issue_count >= 0)
) STRICT;
`

export const BLOB_STATS_INITIAL_ROW_SQL = `
INSERT INTO blob_stats(
  id, registered_count, registered_bytes, file_count, file_bytes,
  unused_count, unused_bytes, issue_count
) VALUES(1, 0, 0, 0, 0, 0, 0, 0);
`

export const BLOB_STATS_TRIGGER_SQL = `
CREATE TRIGGER blob_stats_blobs_insert AFTER INSERT ON blobs
BEGIN
  UPDATE blob_stats
  SET registered_count = registered_count + 1,
      registered_bytes = registered_bytes + NEW.size
  WHERE id = 1;
END;

CREATE TRIGGER blob_stats_blobs_delete AFTER DELETE ON blobs
BEGIN
  UPDATE blob_stats
  SET registered_count = registered_count - 1,
      registered_bytes = registered_bytes - OLD.size
  WHERE id = 1;
END;

CREATE TRIGGER blob_stats_blobs_update_size AFTER UPDATE OF size ON blobs
WHEN OLD.size <> NEW.size
BEGIN
  UPDATE blob_stats
  SET registered_bytes = registered_bytes - OLD.size + NEW.size
  WHERE id = 1;
END;

CREATE TRIGGER blob_stats_candidate_clear AFTER UPDATE OF candidate ON blob_gc_files
WHEN OLD.candidate IS NOT NULL AND NEW.candidate IS NULL
BEGIN
  UPDATE blob_stats
  SET unused_count = unused_count - 1,
      unused_bytes = unused_bytes - OLD.size
  WHERE id = 1;
END;
`

export const BLOB_STATS_SQL = [
  BLOB_STATS_TABLE_SQL,
  BLOB_STATS_INITIAL_ROW_SQL,
  BLOB_STATS_TRIGGER_SQL,
].join('\n')

export const BLOB_STATS_TRIGGERS = Array.from(
  BLOB_STATS_TRIGGER_SQL.matchAll(/CREATE TRIGGER (\w+)/g),
  match => match[1],
)

/** Recompute only the scan-inventory counters. Registered counters are trigger-maintained. */
export function refresh_blob_gc_stats(db: V3Database): void {
  const row = db.prepare(`SELECT
    COUNT(*) FILTER (WHERE root <> '') AS file_count,
    COALESCE(SUM(size) FILTER (WHERE root <> ''), 0) AS file_bytes,
    COUNT(candidate) AS unused_count,
    COALESCE(SUM(size) FILTER (WHERE candidate IS NOT NULL), 0) AS unused_bytes,
    COUNT(issue) AS issue_count
    FROM blob_gc_files`).get() as {
    file_count: number
    file_bytes: number
    unused_count: number
    unused_bytes: number
    issue_count: number
  }

  db.prepare(`UPDATE blob_stats
    SET file_count = ?, file_bytes = ?, unused_count = ?, unused_bytes = ?, issue_count = ?
    WHERE id = 1`).run(
    Number(row.file_count),
    Number(row.file_bytes),
    Number(row.unused_count),
    Number(row.unused_bytes),
    Number(row.issue_count),
  )
}
