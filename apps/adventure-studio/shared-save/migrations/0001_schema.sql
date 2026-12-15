CREATE TABLE IF NOT EXISTS game_state (
  game_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_revisions (
  game_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  state_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, revision)
);

CREATE TABLE IF NOT EXISTS game_assets (
  game_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length > 0 AND byte_length <= 1900000),
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, sha256)
);

CREATE INDEX IF NOT EXISTS game_assets_hash ON game_assets(game_id, sha256);
