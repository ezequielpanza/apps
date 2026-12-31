PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('owner','writer','reader')),
  enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
  expires INTEGER NOT NULL, touched INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS api_tokens (
  hash TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
  label TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
  position REAL NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)),
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS tasks_parent ON tasks(parent_id);
CREATE INDEX IF NOT EXISTS tasks_position ON tasks(position);
CREATE TRIGGER IF NOT EXISTS task_initial_version AFTER INSERT ON tasks
WHEN NEW.version != 1
BEGIN SELECT RAISE(ABORT, 'version_conflict'); END;
CREATE TRIGGER IF NOT EXISTS task_version BEFORE UPDATE ON tasks
WHEN NEW.version != OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'version_conflict'); END;
CREATE TRIGGER IF NOT EXISTS task_cycle_insert AFTER INSERT ON tasks
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'parent_cycle') WHERE NEW.id IN (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.parent_id UNION
      SELECT t.parent_id FROM tasks t JOIN ancestors a ON t.id=a.id WHERE t.parent_id IS NOT NULL
    ) SELECT id FROM ancestors
  );
END;
CREATE TRIGGER IF NOT EXISTS task_cycle_update AFTER UPDATE OF parent_id ON tasks
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'parent_cycle') WHERE NEW.id IN (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.parent_id UNION
      SELECT t.parent_id FROM tasks t JOIN ancestors a ON t.id=a.id WHERE t.parent_id IS NOT NULL
    ) SELECT id FROM ancestors
  );
END;
CREATE TABLE IF NOT EXISTS import_rows (
  id TEXT PRIMARY KEY, parent_id TEXT, position REAL NOT NULL, data TEXT NOT NULL
);
