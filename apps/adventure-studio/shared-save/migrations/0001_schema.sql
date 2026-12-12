CREATE TABLE IF NOT EXISTS game_state (
  game_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  state_key TEXT NOT NULL,
  state_sha256 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_editors (
  game_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  PRIMARY KEY (game_id, subject)
);

CREATE INDEX IF NOT EXISTS game_editors_subject ON game_editors(subject);

CREATE TABLE IF NOT EXISTS game_revisions (
  game_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  state_key TEXT NOT NULL,
  state_sha256 TEXT NOT NULL,
  editor_subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, revision)
);
