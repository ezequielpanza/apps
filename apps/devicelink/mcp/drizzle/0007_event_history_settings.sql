CREATE TABLE IF NOT EXISTS event_history_settings (
 device_id TEXT PRIMARY KEY,
 retention_days INTEGER NOT NULL
);
