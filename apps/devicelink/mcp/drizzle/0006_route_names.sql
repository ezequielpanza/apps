CREATE TABLE IF NOT EXISTS route_names (
 device_id TEXT NOT NULL, route_id TEXT NOT NULL, name TEXT, revision INTEGER NOT NULL,
 PRIMARY KEY(device_id,route_id)
);
