# Snapshot sync in 1.2.238

## Boat and station identity

`Boat` is the stable data owner and is identified by `boatId`. Each phone/server installation is a `station` identified by `stationId`; one Boat may have several stations. Every snapshot/import request carries both identifiers: `boatId` selects the Boat grouping, and `stationId` records which station supplied that row. The route's `{stationId}` remains the source station and must match the body `stationId`.

For a legacy full snapshot sync that omits `boatId`, compatibility uses `boatId = stationId`, treating that existing station as the initial Boat. This preserves existing `/api/station/{stationId}/...` URLs and data flow. A replacement/new phone is a new station and must be explicitly assigned the existing Boat's `boatId`; the service never guesses that it belongs to the same Boat from its name, phone, or another station's ID. Battery-history import requires an explicit `boatId` because its source cannot be inferred safely.

The API contract below is additive. Existing state, pairing, commands, and export routes remain in `STATIONS`, partitioned by `stationId`. Full snapshots and imported battery-history rows are forwarded to `BOATS`, a separate Durable Object namespace partitioned by stable `boatId`; each row records `stationId` as its source. The binding and class migration are declared in `wrangler.toml`. GitHub Actions reports the backend deployment and URL publication successful for commit `43ad584` (run `49395255088`); this confirms the deploy job completed, not that every live endpoint or secret-backed route passed an end-to-end request.

## Dashboard account and device invites

`/dashboard` now serves the account landing page. `POST /api/boat/accounts` accepts `{action:'create'|'connect',name,password}`. Passwords must be 12–128 characters; a normalized Boat name is used as the account key. The account Durable Object stores a random salt and PBKDF2-HMAC-SHA256 verifier (310,000 iterations), never plaintext. Failed account lookups use a dummy derivation and known-account login failures are throttled after 12 attempts per 15-minute window. Before production, configure Cloudflare edge rate limiting for account creation and login as well.

Successful creation/login issues a random 256-bit session token. The Boat DO stores only its SHA-256 digest and an expiry; Dashboard keeps the bearer in `sessionStorage`, not `localStorage`, and calls logout to revoke it. Sessions expire after 30 days. `GET /api/boat/{boatId}/state` accepts Dashboard or Client sessions, returns live current state only, and notes that the viewer is connected so existing Station approval prompts can authorize live transmission. Dashboard code does not receive the separate station pairing token.

Dashboard issues role-scoped invitations using `POST /api/boat/{boatId}/invites` with `{role:'station'|'client'}` and a valid Dashboard session. It displays the returned code once. The code format is `BSI1.<boatId>.<random-192-bit-secret>`; only the SHA-256 secret digest is stored. An invitation expires in 10 minutes, is single-use, and can only be redeemed for the role that was selected when it was issued. `POST /api/boat/invites/redeem` accepts the code, role, and the device's own identity. A Station invitation binds that existing `stationId` to `boatId` while preserving its station bearer token. A Client invitation returns a 30-day read-only client token. Neither role receives a token capable of writing another station's state.

The Dashboard bundles `vendor/qrcode-generator-2.0.4.js` and renders a role-scoped QR containing `{type:'boat-invite',code,role}`; it also exposes the one-time code for manual entry. `stations.js` parses and redeems the invite for Station or Client, using the native QR scan event when available and preserving the existing `stationId` for a Station. These paths are present in the 1.2.238 source, but no physical end-to-end pairing test is recorded. Moving an existing Station to a new Boat updates only its Boat association; snapshots already stored under the old Boat are not copied or modified.

The Android server records one complete live snapshot locally every five seconds. The local ring keeps up to seven days. The two manual actions send either the last 24 hours or all locally retained snapshots in batches to:

`POST /api/station/{stationId}/snapshots`

Requests use the existing station bearer token. The body is `{boatId,stationId,snapshots:[...]}`; for a legacy caller, omitted `boatId` defaults to the route `stationId`, and omitted `stationId` defaults to the route station. A supplied `stationId` must match the route. A batch contains up to 500 rows and is limited to 1 MiB. Cloudflare stores each complete JSON payload in the `snapshots` SQLite table of the `BoatSnapshots` Durable Object keyed by `boatId`; `station_id` records the sending station. The composite key `(time_ms,station_id,record_type,source_key)` makes retries idempotent while allowing multiple stations and record types at one timestamp. Old rows are pruned to seven days when a batch arrives.

Full records use `record_type=full`, `source_key=''`, and `completeness=complete`. The additive `POST /api/station/{stationId}/snapshot-imports/battery-history` contract is `{boatId,stationId,records:[{time,sourceKey,fields,provenance}]}`. Imported rows retain source `stationId` and Boat grouping `boatId`, with `record_type=battery_history` and `completeness=partial`. The key prevents a partial history row from replacing a complete full snapshot at the same timestamp. Retries upsert only the partial row with the same timestamp/source station/source key. Imports merge fields and provenance: estimated values can fill missing fields, a measured value replaces an earlier estimate, and a later estimate cannot overwrite a measured field. Complete full snapshots remain separate and unchanged.

The local Android schema has nullable `boat_id` and `station_id` columns plus the same IDs in each snapshot JSON. Its upgrade adds the columns with `ALTER TABLE` and keeps all existing rows; legacy snapshots that have no IDs stay null until an explicit association step. Capture uses the current stored `stationId` (or derives the same `bs-<existing stationCode>` value without writing a new ID). For compatibility, a station with no explicit `bs.boatId` uses its existing `stationId` as the initial Boat ID. This does not rewrite the station identity or alter old records.

Administrative association is still available as a server-only fallback, but normal device linking must use the Dashboard invite. Example administrative request:

```http
POST /api/station/bs-S24STATIONID/boat-association
Authorization: Bearer <BOAT_ASSOCIATION_TOKEN>
Content-Type: application/json
```

```json
{"boatId":"boat-a50-existing"}
```

Association is stored in that station's `StationState` metadata. Legacy full sync without `boatId` continues to work and is routed to the station's assigned Boat, or to itself as the initial Boat if not yet assigned. A supplied `boatId` must equal the saved association; otherwise the request is rejected. Battery-history import requires an explicit `boatId` and an existing matching association, except that the initial station may use its own station ID as its initial Boat ID.

To move A50 and S24 under the same Boat, Dashboard emits a `station` invitation and the Station scans or enters the code. S24 keeps its existing `stationId` and token; the invite changes only its Boat association. An invitation may explicitly move an existing station to a different Boat, but stored snapshot rows under its former Boat remain untouched. Never infer the shared Boat from station ID, device name, or model.

Live state remains at the existing `/api/station/{stationId}/state` endpoint. The server sends live snapshots only while at least one connected client has been explicitly approved. `/state` returns only the newest live snapshot; it strips embedded battery, GPS-route, and motion-history arrays. Client apps do not receive Boat history. The server-side reader contract is `GET /api/boat/{boatId}/snapshots?since={epochMs}&until={epochMs}&limit=500&stationId={optional}`; it reads the Boat-level DO, is limited to seven days and 500 rows, and requires `Authorization: Bearer <SNAPSHOT_READ_TOKEN>` server-side. It is not authorized by the station pairing token.

## Existing historical consumers

These routes are additive. They do not replace, modify, or migrate the existing battery-history store. `wrangler.toml` declares `STATIONS` for legacy station state and `BOATS` for the new Boat snapshot store; no D1 binding is present. Dashboard reads current data from `/state`; the source that backs the historical Battery Station MCP/Dashboard queries is not present in this repository. Therefore, these new rows will not appear in those historical views until their external reader is connected to `/api/boat/{boatId}/snapshots`.

The import route only accepts partial battery-history rows; it does not read the external source itself. It is server-to-server only and requires `Authorization: Bearer ...` matching the Worker secret `SNAPSHOT_IMPORT_TOKEN`. A missing secret makes the endpoint return 503; an absent or incorrect bearer returns 401. The route never accepts the station pairing token or a query-string token for this operation. The Boat association route separately requires `BOAT_ASSOCIATION_TOKEN`; the Boat history reader requires `SNAPSHOT_READ_TOKEN`. Configure each only in the backend's secret store (for example, `wrangler secret put SNAPSHOT_IMPORT_TOKEN` in its authorized environment); never put them in the app, Dashboard JavaScript, a URL, or the repository. Secret values are not stored in this repository. The successful deployment workflow does not establish whether each secret-backed route is configured; that must be verified without exposing secret values.

The intended MCP write contract is:

```http
POST /api/station/{stationId}/snapshot-imports/battery-history
Authorization: Bearer <server-only SNAPSHOT_IMPORT_TOKEN>
Content-Type: application/json
```

```json
{"boatId":"boat-123","stationId":"bs-ABCD1234EFGH5678","records":[{"time":1730000000000,"sourceKey":"bank-identity","fields":{"voltage":12.8},"provenance":{"source":"battery_history"}}]}
```

`records` accepts 1–500 rows up to 1 MiB per request. `time` is epoch milliseconds; `sourceKey` must be a stable source identity for that battery/row; `fields` carries only available battery readings; `provenance` identifies source and field completeness. `boatId` is required; route `stationId` is the importing/source station. Rows are written to the Boat-level DO with `record_type=battery_history`, `completeness=partial`. Repeating the same `(time,stationId,record_type,sourceKey)` is an idempotent upsert of that partial row. Fields merge independently: estimates can fill gaps, measured readings replace estimates, and estimates cannot replace measured readings; field-level provenance is retained. A complete full snapshot at the same Boat/timestamp/source station has a separate record type and is preserved. Expected success is `{ok:true,accepted:N,receivedAt,completeness:"partial"}`.

A real import still needs the owning historical MCP/worker source/configuration, read endpoint or binding, its schema, per-row battery identity, and the mapping of source fields to `fields` and `provenance`. The MCP implementation/repository is not available in this checkout or in the connected GitHub installations, so no source reader or MCP write call can be wired here. The existing Dashboard history consumer also is not in this repository. The web client currently sends legacy full-sync batches without `boatId`, so it creates a separate initial Boat per station; it needs a persistent Boat assignment setting/pairing flow to let A50 and S24 send the same `boatId`. That association must be explicit and stable across app reinstall/device replacement; no automatic mapping from station ID is safe. No public Dashboard URL, production Worker, or existing `battery_history` store is changed by this code.

The `BOATS` Durable Object binding, migration, and snapshot routes are present in this commit; the backend deploy workflow completed successfully (run `49395255088`). A live request test is still needed to confirm the binding/migration and a manual station upload. The read/import routes additionally depend on `SNAPSHOT_READ_TOKEN` and `SNAPSHOT_IMPORT_TOKEN`; workflow success alone does not prove those secrets are configured. Do not treat code or deployment success as proof of end-to-end sync until those requests are verified.

