CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  principal TEXT NOT NULL,
  event_name TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_subscriptions_event_expiry ON subscriptions(event_name, expires_at);

CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  accepted INTEGER NOT NULL,
  status_code INTEGER,
  error TEXT
);

CREATE INDEX idx_deliveries_occurred_at ON deliveries(occurred_at DESC);
