CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES users(email),
  rp_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS passkeys_email ON passkeys(email,rp_id);
CREATE TABLE IF NOT EXISTS passkey_challenges (
  hash TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,
  email TEXT,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
