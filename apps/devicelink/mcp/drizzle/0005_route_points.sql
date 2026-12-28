CREATE TABLE IF NOT EXISTS route_points (
 device_id TEXT NOT NULL, id TEXT NOT NULL, route_id TEXT NOT NULL, sequence INTEGER NOT NULL,
 measured_at TEXT NOT NULL, received_at TEXT NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(device_id,id), UNIQUE(device_id,route_id,sequence)
);
CREATE INDEX IF NOT EXISTS idx_route_points_route ON route_points(device_id,route_id,sequence);
CREATE INDEX IF NOT EXISTS idx_route_points_retention ON route_points(received_at);
CREATE TABLE IF NOT EXISTS route_delivery (
 device_id TEXT NOT NULL, route_id TEXT NOT NULL, last_notify_at INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(device_id,route_id)
);
