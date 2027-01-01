export const PACK_MOVE_SQL = `
CREATE TABLE IF NOT EXISTS blob_pack_pending_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  blob_id TEXT NOT NULL UNIQUE REFERENCES blobs(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  payload_size INTEGER NOT NULL CHECK(payload_size > 0),
  used_bytes INTEGER NOT NULL DEFAULT 0 CHECK(used_bytes >= 0),
  used_records INTEGER NOT NULL DEFAULT 0 CHECK(used_records BETWEEN 0 AND 64),
  waiting_for INTEGER REFERENCES blob_pack_retired_segments(location_id) ON DELETE SET NULL,
  packed INTEGER NOT NULL DEFAULT 0 CHECK(packed IN (0,1))
) STRICT;

-- A displaced record is a real, readable loose Blob, even if its parent goal
-- is cancelled. Never turn it into a fresh goal with a fresh budget.
CREATE TABLE IF NOT EXISTS blob_pack_move_scratch (
  goal INTEGER NOT NULL REFERENCES blob_pack_pending_moves(id) ON DELETE CASCADE,
  blob_id TEXT PRIMARY KEY REFERENCES blobs(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS pack_scratch_by_goal ON blob_pack_move_scratch(goal);

-- The exact verified replacement must still be live before unlinking loose.
CREATE TABLE IF NOT EXISTS blob_pack_move_cleanup (
  location_id INTEGER PRIMARY KEY REFERENCES blob_pack_entries(id) ON DELETE CASCADE,
  root TEXT NOT NULL,
  signature TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS blob_pack_move_staging (
  token TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  purpose TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  location_id INTEGER REFERENCES blob_pack_entries(id) ON DELETE SET NULL
) STRICT;
CREATE INDEX IF NOT EXISTS pack_staging_by_location ON blob_pack_move_staging(location_id);
CREATE INDEX IF NOT EXISTS pack_pending_by_lease ON blob_pack_pending_moves(waiting_for);
`
