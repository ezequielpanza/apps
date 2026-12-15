CREATE TABLE IF NOT EXISTS edit_login_attempts (
  game_id TEXT NOT NULL,
  client_bucket_hash TEXT NOT NULL,
  bucket_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  PRIMARY KEY (game_id, client_bucket_hash, bucket_start)
);

CREATE INDEX IF NOT EXISTS edit_login_attempts_expiry
  ON edit_login_attempts(game_id, bucket_start);
