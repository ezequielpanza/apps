# Monkey Island 7 shared Live Edit save

This isolated preview stores the complete Monkey Island 7 editing state and every game asset in D1. Pages continues serving the application code only. Jugar reads the published revision and content-addressed asset bytes from the Worker without a player login. D1 holds the revision snapshots, edit sessions, and one BLOB row per image or animation. R2 and Google Drive are not used.

The preview Worker serves the Adventure Studio code and PWA through a read-only GET/HEAD proxy to `https://adventure-studio.pages.dev`; it never forwards cookies or authorization headers. The Worker API stays same-origin with the preview UI and serves game state and assets from D1. The single per-game `EDIT_PASSWORD` Worker secret is validated only on the server. A valid password creates a 30-day, game-scoped D1 session; the browser keeps only its opaque `Secure; HttpOnly; SameSite=Strict` cookie. D1 stores a hash of the random session token, never the password or token. The password is sent once in the validation request body, not retained in JavaScript, local storage, IndexedDB, URLs, or logs. If the secret is unset, writes return `503 editing_not_configured`; missing or invalid sessions return `401`.

There are no user accounts, editor identities, roles, Cloudflare Access requirements, or anonymous write paths. The client gate is opt-in with `?sharedSave=1` on localhost or the dedicated preview Worker host. The production Pages host cannot turn it on with a query string.

## State and assets

- D1 stores full immutable revision JSON and the current revision pointer.
- Every game asset is a content-addressed D1 BLOB row with SHA-256, MIME type, byte length, and bytes.
- Each asset is limited to 1,900,000 bytes, leaving a 100,000-byte margin below Cloudflare D1's 2,000,000-byte row limit. Inline base64 assets and missing object references are rejected.
- Public reads work without a password. State and asset writes require an active per-game server session and a revision precondition; stale clients receive HTTP 409.
- Migration is explicit and only writes when the remote revision is 0. A successful cloud read wins over a stale local MI7 copy; the replaced local snapshot is retained as a backup.
- A save is reported confirmed only after the Worker persists it. Offline work stays as a pending IndexedDB draft and can be resumed against its original revision.
- The initial D1 database `adventure-studio` is isolated from production Pages. The preview Worker configuration points to that database only.

## Local preview

```sh
npm ci
npm run db:migrate:local
umask 077
printf 'EDIT_PASSWORD=%s\\n' "$(openssl rand -hex 32)" > .dev.vars
npm run dev
npm test
```

The random key above is local-only; `.dev.vars*` is ignored by Git. The test harness generates a separate ephemeral key at runtime and covers missing/wrong/correct passwords, public reads, a fresh client reusing the same profile cookie, a clean profile denied write, logout/revocation, complete snapshot roundtrip, conflicts, assets, and offline resume.

## Hosted preview

The isolated Worker is `adventure-studio-shared-save-preview`; it can be deployed only with the dedicated preview configuration. The preview D1 database is `adventure-studio`. Apply the migrations, set a throwaway preview password using `wrangler secret put EDIT_PASSWORD`, and deploy the Worker. `wrangler secret put` prompts without displaying the value. Do not reuse a production password. The PR remains isolated and Pages production is unchanged.
