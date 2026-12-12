# Monkey Island 7 shared Live Edit save (isolated preview)

This branch implements shared persistence for the `monkeyisland7` game only. The editor panel is hidden unless the editor runs on `localhost`/`127.0.0.1`/`[::1]` with `?sharedSave=1`. The production Pages hostname cannot activate it with that query, and its normal gameplay path is unchanged.

## Data and writes

- D1 stores the current revision pointer and per-game editor subjects. Empty ACL means deny. No ACL management route exists.
- Every accepted save also records an immutable revision row in D1. `GET /revisions` lists the last 100 revisions and `GET /revisions/{n}` returns an older snapshot for comparison.
- R2 stores immutable JSON revision snapshots and content-addressed assets under `games/monkeyisland7/...`. State accepts only `sha256:<64 hex>` asset references, checks that each object exists, rejects inline data URLs, and never stores asset bytes/base64 in D1 or JSON state.
- Public GET reads support play sessions. Every state and asset PUT requires a cryptographically verified Access RS256 JWT (the Cloudflare Access injected assertion or a Bearer token), a subject row for this game, and a revision precondition. Missing Access/JWKS configuration fails closed. There is no deployed fake-user path.
- Writes upload the immutable R2 object first and then advance D1 with a compare-and-swap revision update. A concurrent stale writer gets HTTP 409; its revision cannot replace the winner.
- Migration is an explicit button and only writes against revision 0. Reading the cloud never applies it to local state. Applying a remote revision requires confirmation and keeps a local IndexedDB backup.
- Offline revisions stay in IndexedDB as pending. The interface says the save is unconfirmed and resume retries against the same base revision. A conflict remains pending for explicit comparison.
- Local edits continue to use the editor's existing browser persistence. The preview layer does not clear or replace that storage during migration.

## Local run

From this directory:

```sh
npm install
npm run db:migrate:local
npm run dev
```

Then open `http://localhost:8788/?sharedSave=1` (or the editor's local URL with that query) to show the preview panel. The local Worker starts with blank Access audience/JWKS values and therefore denies writes until an operator supplies a valid test Access issuer, audience, JWKS URL, and a per-game editor row. Never seed the test identities outside the test harness. The D1 and R2 bindings in `wrangler.toml` are local-only bindings.

The tests use Miniflare's local Worker, D1 and R2 implementations. Their fake editor subjects and ephemeral signing keys live only in `tests/shared-save.test.mjs`.

```sh
npm test
```

## Covered locally

- Two independent editor clients load the same revision; the second stale write receives 409 and cannot replace the first.
- Anonymous writes and a valid identity without this game's ACL are denied. Asset writes use the same check.
- Explicit migration creates the first revision only on an empty cloud state.
- Assets are hash-verified, deduplicated, retrievable by reference, and missing references/data URLs are rejected.
- A pending draft survives a clean client instance in IndexedDB and resumes after connectivity returns.
- The activation gate is opt-in and rejects the production Pages hostname.

## Minimum hosted preview resources

The local implementation is ready, but this repository has no Cloudflare credentials. For a hosted test, provision only an isolated non-production Worker with a private D1 database and R2 bucket, apply `migrations/0001_schema.sql`, and configure Cloudflare Access JWT issuer/audience/JWKS plus the Worker route. Add the test editor's verified Access subject to `game_editors` for `monkeyisland7`. The static editor must route `/api/v1/*` to that Worker (or use an explicitly configured API URL and allowed origin). No production Pages route, other game's ACL, shared password, client-side signing key, or anonymous write policy is needed.

This branch has not made a hosted write or a second-browser hosted read. Those require the isolated Cloudflare resources and Access subject above.
