# DeviceLink 0.3.29

Android, Cloudflare transport, MCP and pairing source live in this project.

- `android/` contains the Android application. Package `com.chezteam.devicelink`, versionCode 29. Build a release using the original private JKS and local `signing.properties`; neither is stored in this repository.
- `cloudflare/` contains the canonical `devicelink` Worker. HTTP requests use a fixed allowlist and the existing pairing Site. WSS uses the existing SQLite Durable Object namespace owned by `devicelink-channel`. The old Worker stays online for older clients. Do not deploy the legacy configuration as part of the canonical workflow or create another namespace.
- `mcp/` and `pairing/` mirror the existing Sites deployments. The Sites remain the authenticated ChatGPT MCP and pairing façades. Their existing D1 database, identity, secrets and deployment settings remain in place. Deploy changes to Sites through its authorized publishing workflow. These mirrors contain no credentials or database contents.
- `tests/` runs an isolated workerd/SQLite integration test with synthetic identities. Install dependencies with `npm ci` and run `npm test` in that directory. Android tests and checks are in `android/tests/`.

WebSocket is the only Android transport, with configurable Ping and no HTTP polling or fallback. Legacy Android transport and Beat interval preferences are removed on upgrade. Solo Wi-Fi and Cloud settings govern the socket. GPS is demand-driven, with explicit monitoring and alarm sessions preserved. Android Doze can delay connectivity and execution. The daily Ping estimate is a model, not a device measurement.

Canonical endpoint `https://devicelink.ezequielpanza.workers.dev`, WebSocket `wss://devicelink.ezequielpanza.workers.dev/socket`. The old endpoint remains available at `https://devicelink-channel.ezequielpanza.workers.dev`. Pairing continues through the existing authenticated Site. Keep the legacy namespace and endpoint until physical migration is verified and removal is authorized.

Android uses HTTPS for the user-initiated pairing page and the authenticated WSS upgrade. The server retains its legacy HTTP endpoints for older apps. No server deployment is needed for 0.3.29.

The GPS disconnect timeout is configurable in Settings (5, 15, 30, 60 or 120 seconds; default 30). It starts at detected loss of an authenticated WSS connection and does not restart on failed reconnects. Local visible GPS, explicit continuous monitoring, geofences and speed alarms remain independent. Android may delay detection or execution during sleep.

The Android interface groups settings into Conexión, GPS y sensores, Voz, Control de Android, Funciones y eventos, Diagnóstico and Acerca de. The dashboard keeps connection, usage and local sensor status visible. Navigation does not enable sensors or permissions.
