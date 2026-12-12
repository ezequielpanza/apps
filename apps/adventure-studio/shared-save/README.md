# Shared Live Edit save (preview)

Status: design preview only. This branch does not change the editor or enable writes.

## Current behavior

Adventure Studio stores project structure and metadata in `localStorage`, and room backgrounds in IndexedDB. The Monkey Island 7 player also reads browser-local Live Edit overrides. The project has no game-save API, Cloudflare Worker binding, R2 bucket, or revision endpoint in this repository.

## Proposed contract

- `GET /api/v1/games/{gameId}/state`: public read of the latest committed revision. Return the revision and canonical state.
- `PUT /api/v1/games/{gameId}/state`: require a verified Cloudflare Access JWT, an editor allowlist entry for this game, and an `If-Match` revision. Reject missing credentials with 401, unauthorized game access with 403, and stale revisions with 409 plus the current revision.
- `PUT /api/v1/games/{gameId}/assets/{sha256}`: same authorization and game scope; accept validated image/audio types only. Store immutable content-addressed objects in R2. State refers to asset keys and metadata, never base64.
- Keep authoritative state revisions and per-game editor ACLs in D1. Commit with a conditional revision update so two editors cannot silently overwrite each other. Store immutable revision snapshots and clean up unreferenced assets asynchronously.
- Client migration is an explicit compare-and-confirm action. Show local and cloud revision summaries first. A local draft never auto-overwrites a newer cloud revision.
- Persist local edits to IndexedDB as pending drafts when offline. Show “Pendiente, sin sincronizar” until the server confirms. Retry only against the base revision; route conflicts to an explicit compare/resolve flow.
- Apply shared loads only to the selected game. Keep the current local project as a recoverable backup until migration validation succeeds.

## Required Cloudflare setup before an executable preview

1. A Cloudflare Worker route for the Adventure Studio API, isolated from the public Pages static files.
2. A D1 database binding and migration for `game_state` revisions and `game_editors` ACL rows.
3. A private R2 bucket binding for content-addressed assets.
4. A Cloudflare Access application for the API, with its team domain and audience configured as Worker secrets/variables.
5. Per-game editor email allowlists configured server-side. Do not put credentials, signing keys, or allowlists in frontend code.
6. A non-production Worker environment and bucket/database for the preview.

The current workspace and connected tools expose the GitHub repository and successful Pages deployment, but do not expose Cloudflare Workers, D1, R2, or Access configuration. Without those bindings and Access audience, authorization, conflict, asset, offline, cross-browser, and real-save tests cannot run. This preview deliberately leaves writes disabled until those resources are available.

## Acceptance checks for implementation

- Anonymous visitor can read/play but every write route fails closed.
- Allowlisted editor can save a revision for its game; another game ID is denied.
- Two clients based on the same revision: first save succeeds, second gets 409 without overwriting.
- Offline edit survives reload as pending and syncs only if its base revision is current.
- Image/audio upload is authorized, content-addressed, deduplicated, and referenced by key in JSON.
- Explicit migration compares local and cloud state and preserves the old local copy on every failure.
- A saved real edit reopens in a separate browser and shows the same server revision.
