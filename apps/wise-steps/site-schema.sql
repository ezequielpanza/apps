CREATE TABLE IF NOT EXISTS site_proof_nonces (nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS site_link_requests (
 hash TEXT PRIMARY KEY, site_user_id TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS site_grants (
 site_user_id TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
 scope TEXT NOT NULL CHECK(scope IN ('tasks:read','tasks:read tasks:write')),
 created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS site_grants_email ON site_grants(email);
