CREATE TABLE IF NOT EXISTS edit_sessions (
  game_id TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, session_hash)
);

CREATE INDEX IF NOT EXISTS edit_sessions_expiry ON edit_sessions(game_id, expires_at);
