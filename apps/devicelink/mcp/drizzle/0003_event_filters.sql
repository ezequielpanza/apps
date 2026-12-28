ALTER TABLE subscriptions ADD COLUMN filters TEXT NOT NULL DEFAULT '{}';
CREATE INDEX idx_subscriptions_principal ON subscriptions(principal, event_name, expires_at);
ALTER TABLE commands ADD COLUMN event_timestamp TEXT;
ALTER TABLE commands ADD COLUMN event_data TEXT;
