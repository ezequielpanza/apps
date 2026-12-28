CREATE TABLE IF NOT EXISTS rule_events (
 id TEXT PRIMARY KEY, command_id TEXT NOT NULL, device_id TEXT NOT NULL,
 timestamp TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rule_events_device ON rule_events(device_id, timestamp);
