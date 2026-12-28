CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  principal TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX idx_devices_principal ON devices(principal);
