CREATE TABLE IF NOT EXISTS oauth_transactions (
 hash TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
 payload TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_codes (
 hash TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
 client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, resource TEXT NOT NULL,
 scope TEXT NOT NULL, challenge TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_grants (
 id TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
 client_id TEXT NOT NULL, resource TEXT NOT NULL, scope TEXT NOT NULL,
 refresh_hash TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_access (
 hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
 expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_access_grant ON oauth_access(grant_id);
CREATE TABLE IF NOT EXISTS mcp_requests (
 email TEXT NOT NULL REFERENCES users(email), request_id TEXT NOT NULL,
 request_hash TEXT NOT NULL, response TEXT NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(email,request_id)
);
