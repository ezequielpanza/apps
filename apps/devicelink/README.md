# DeviceLink 0.3.32

Android, Cloudflare transport, MCP and pairing source live in this project.

- `android/` contains the Android application. Package `com.chezteam.devicelink`, versionCode 32. Build a release using the original private JKS and local `signing.properties`; neither is stored in this repository.
- `cloudflare/` contains the canonical `devicelink` Worker. HTTP requests use a fixed allowlist and the existing pairing Site. WSS uses the existing SQLite Durable Object namespace owned by `devicelink-channel`. The old Worker stays online for older clients. Do not deploy the legacy configuration as part of the canonical workflow or create another namespace.
- `mcp/` and `pairing/` mirror the existing Sites deployments. The Sites remain the authenticated ChatGPT MCP and pairing façades. Their existing D1 database, identity, secrets and deployment settings remain in place. Deploy changes to Sites through its authorized publishing workflow. These mirrors contain no credentials or database contents.
- `tests/` runs an isolated workerd/SQLite integration test with synthetic identities. Install dependencies with `npm ci` and run `npm test` in that directory. Android tests and checks are in `android/tests/`.

WebSocket is the only Android transport, with configurable Ping and no HTTP polling or fallback. Legacy Android transport and Beat interval preferences are removed on upgrade. Solo Wi-Fi and Cloud settings govern the socket. GPS is demand-driven, with explicit monitoring and alarm sessions preserved. Android Doze can delay connectivity and execution. The daily Ping estimate is a model, not a device measurement.

Canonical endpoint `https://devicelink.ezequielpanza.workers.dev`, WebSocket `wss://devicelink.ezequielpanza.workers.dev/socket`. The old endpoint remains available at `https://devicelink-channel.ezequielpanza.workers.dev`. Pairing continues through the existing authenticated Site. Keep the legacy namespace and endpoint until physical migration is verified and removal is authorized.

Android uses HTTPS for the user-initiated pairing page and the authenticated WSS upgrade. The server retains its legacy HTTP endpoints for older apps. Route sync and remote settings require the compatible MCP and socket-owner updates included here.

The GPS disconnect timeout is configurable in Settings (5, 15, 30, 60 or 120 seconds; default 30). It starts at detected loss of an authenticated WSS connection and does not restart on failed reconnects. Local visible GPS, explicit continuous monitoring, geofences and speed alarms remain independent. Android may delay detection or execution during sleep.

The Android interface groups settings into Conexión, GPS y sensores, Voz, Control de Android, Funciones y eventos, Diagnóstico and Acerca de. The dashboard keeps connection, usage and local sensor status visible. Navigation does not enable sensors or permissions.

## Route tracking

Tracking is off until explicitly started. Time, distance and combined modes use fresh fixes with accuracy checks. Combined mode emits one point when either threshold is met. Distance is conservative about reported accuracy and may miss movement between fixes. Offline tracking is independent of the remote GPS disconnect timeout. Points are stored locally before any upload, with stable IDs and sequence numbers. Cloud acceptance is acknowledged only after durable storage. Retries reuse IDs. Pending points are never automatically deleted.

Choose local only, on-request access, or automatic WSS delivery. Export CSV or delete a route locally from Settings. Cloud copies are private to the device owner and expire 30 days after receipt, with cleanup on access. Cloud deletion is separate from local deletion. Notifications are optional, rate limited to one event per 15 minutes per device. An accepted event does not guarantee a ChatGPT message.

Remote settings require local opt-in. The MCP exposes a versioned allowlist with typed validation. Android permissions, application allowlists, device identity and secrets cannot be changed remotely. Transport-affecting changes are acknowledged before application. Older clients keep their existing transport and queue. The existing legacy Durable Object owner receives the compatible route message extension.

Run Android tests with Gradle testDebugUnitTest; run npm ci and npm test in tests/ and node mcp/tests/events.mjs. Android background execution, location fixes and delivery remain subject to permissions and Doze.

## Automated trips

Three end modes are available for manually started trips. Automatic mode is off by default, requires local confirmation and precise location permission, and cannot be armed through MCP. It starts a trip after sustained valid movement, ends it after sustained low speed, and remains armed for the next trip. Defaults are 5 km/h for 30 seconds to start and below 1 km/h for 10 minutes to stop. Thresholds are configurable. Manual stop-on-stationary trips and automatic trips share one stop threshold and duration. Changes reset the current evidence window and apply to open trips. Completed trips retain their final threshold snapshot.

While armed and waiting, the app requests GPS in 20-second windows every 60 seconds. Confirmed movement extends the window. A stop-detection trip requests updates every 5 seconds. Speed and speed accuracy must be available, fixes must be fresh, and gaps reset the evidence. Missing fixes never count as a stop. Manual pause or stop suppresses automatic restart until a sustained stationary period. Disarming pauses automatically started trips; manually resumed trips remain under manual control. No new Android permissions are added.

Android can restrict foreground location service starts after reboot or from the background. Open the app to resume if Android blocks location. Doze, GPS reception and manufacturer policies can delay detection. Battery consumption has not been physically measured. No background-location permission is requested.

The compact history uses the device's local time. Distance is the approximate sum of straight segments between stored fixes and is unavailable when there are insufficient points or gaps. Older trips without an end timestamp show duration unavailable. Local deletion leaves cloud copies intact and is blocked for unsynced cloud-policy points. CSV export does not request location. MCP can read automation status and change thresholds with existing local remote-control consent, but cannot arm automation or grant Android permissions. The existing Worker and WSS protocol are unchanged.

## Shared stop settings

The manual start flow selects the ending for one trip. Persistent automatic mode independently starts trips on sustained motion and closes them with the same stop detector. It remains locally opt-in and off by default. Existing MCP keys and schema remain unchanged.

On first use after upgrading, an active stop-mode trip's threshold is preserved as the shared setting. If none is active, the most recent paused stop-mode trip is used. Previous defaults are retained privately when different. No trip state, consent, deadline or stored point is changed by migration.
