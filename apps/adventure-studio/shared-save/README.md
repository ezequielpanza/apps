# Monkey Island 7 shared Live Edit save

This preview stores Monkey Island 7's game state in D1 and asset bytes in R2. Public reads remain open so Jugar can load the current revision without an account. Every state or asset write requires the single per-game `EDIT_PASSWORD` Cloudflare Worker secret. The secret is checked by the Worker, sent only in a request body for validation and in a request header for writes, kept in memory by the editor, and never written to HTML, JavaScript, URLs, local storage, IndexedDB, or logs. If the secret is unset, writes return `503 editing_not_configured`; missing or wrong keys return `401`.

There are no user accounts, editor identities, roles, Cloudflare Access requirements, or anonymous write paths. The client gate is opt-in with `?sharedSave=1` on localhost or the dedicated `adventure-studio-shared-save-preview.*.workers.dev` host. The production Pages host cannot turn it on with a query string. Live Edit for the MI7 project asks the Worker to validate the game password before enabling editing; other projects keep their existing behavior.

## State and assets

- D1 stores the current revision pointer and immutable revision history.
- R2 stores revision snapshots and content-addressed assets under `games/monkeyisland7/...`.
- State uses `sha256:<hex>` references; inline base64 assets and missing object references are rejected.
- Public reads work without a password. State and asset PUTs require the password and a revision precondition; stale clients receive HTTP 409.
- Migration is explicit and only writes when the remote revision is 0. A successful cloud read wins over a stale local MI7 copy; the replaced local snapshot is retained as a backup.
- A save is reported confirmed only after the Worker persists it. Offline work stays as a pending IndexedDB draft and can be resumed against its original revision.

## Local preview

```sh
npm ci
npm run db:migrate:local
umask 077
printf 'EDIT_PASSWORD=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npm run dev
npm test
```

The random key above is local-only; `.dev.vars*` is ignored by Git. Remove that file when finished. The test harness generates a separate ephemeral key at runtime and covers missing/wrong/correct keys, public reads, two clients, stale revisions, assets, and offline resume.

## Hosted preview

The repository's existing deployment workflow only deploys the static Pages site; it does not provision a shared-save Worker, D1, or R2. A hosted preview needs one isolated Worker with the game site's static assets, one isolated D1 database, and one isolated R2 bucket. Create these preview-only resources from an already-authorized Wrangler session:

```sh
npx wrangler d1 create adventure-studio-mi7-preview
npx wrangler r2 bucket create adventure-studio-mi7-preview
npm run predev
```

Put the generated D1 ID and bucket name in a separate, ignored `wrangler.preview.toml` based on `wrangler.toml`. Apply `migrations/0001_schema.sql` remotely, then deploy the static editor and API together from that Worker. Set a throwaway preview password with `wrangler secret put EDIT_PASSWORD --config wrangler.preview.toml`; never reuse the production password or storage. `wrangler secret put` prompts without displaying the value. The production Pages hostname remains unable to enable Live Edit through a query string. Production activation still requires an authorized same-origin persistence route, its D1/R2 bindings, and the real password configured as a Cloudflare secret. The existing Actions token has only been observed deploying Pages and has not been shown to have the additional Workers/D1/R2 permissions needed for this preview.
