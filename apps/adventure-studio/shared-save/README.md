# Monkey Island 7 shared Live Edit save

This preview stores Monkey Island 7's game state in D1 and asset bytes in R2. Public reads remain open so Jugar can load the current revision without an account. The single per-game `EDIT_PASSWORD` Cloudflare Worker secret is validated only on the server. A valid password creates a 30-day, game-scoped D1 session; the browser keeps only its opaque `Secure; HttpOnly; SameSite=Strict` cookie. D1 stores a hash of the random session token, never the password or token. The password is sent once in the validation request body, not retained in JavaScript, local storage, IndexedDB, URLs, or logs. If the secret is unset, writes return `503 editing_not_configured`; missing or invalid sessions return `401`.

There are no user accounts, editor identities, roles, Cloudflare Access requirements, or anonymous write paths. The client gate is opt-in with `?sharedSave=1` on localhost or the dedicated `adventure-studio-shared-save-preview.*.workers.dev` host. The production Pages host cannot turn it on with a query string. En Opciones se ingresa la clave compartida; al validarla, el Worker crea una sesión HttpOnly que vuelve a habilitar Live Edit al reabrir el mismo perfil. El acceso se puede cerrar desde Opciones; los demás juegos conservan su comportamiento actual.

## State and assets

- D1 stores the current revision pointer and immutable revision history.
- R2 stores revision snapshots and content-addressed assets under `games/monkeyisland7/...`.
- State uses `sha256:<hex>` references; inline base64 assets and missing object references are rejected.
- Public reads work without a password. State and asset PUTs require an active per-game server session and a revision precondition; stale clients receive HTTP 409. The cookie is limited to `/api/v1/games/monkeyisland7`, lasts 30 days, and can be revoked from Opciones.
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

The random key above is local-only; `.dev.vars*` is ignored by Git. Remove that file when finished. The test harness generates a separate ephemeral key at runtime and covers missing/wrong/correct passwords, public reads, a fresh client reusing the same profile cookie, a clean profile denied write, logout/revocation, complete snapshot roundtrip, conflicts, assets, and offline resume.

## Hosted preview

The repository's existing deployment workflow only deploys the static Pages site; it does not provision a shared-save Worker, D1, or R2. A hosted preview needs one isolated Worker with the game site's static assets, one isolated D1 database, and one isolated R2 bucket. Create these preview-only resources from an already-authorized Wrangler session:

```sh
npx wrangler d1 create adventure-studio-mi7-preview
npx wrangler r2 bucket create adventure-studio-mi7-preview
npm run predev
```

Put the generated D1 ID and bucket name in a separate, ignored `wrangler.preview.toml` based on `wrangler.toml`, with the preview D1 database name and R2 bucket name. Apply the schema and session migrations, set a throwaway preview password, stage the static files, then deploy the Worker: `npx wrangler d1 migrations apply adventure-studio-mi7-preview --remote --config wrangler.preview.toml`, `npx wrangler secret put EDIT_PASSWORD --config wrangler.preview.toml`, `npm run predev`, `npx wrangler deploy --config wrangler.preview.toml`. Never reuse production storage or its password; `wrangler secret put` prompts without displaying the value. The production Pages hostname remains unable to enable Live Edit through a query string. Production activation still requires an authorized same-origin persistence route, its D1/R2 bindings, and the real password configured as a Cloudflare secret. The existing Actions token has only been observed deploying Pages and has not been shown to have the additional Workers/D1/R2 permissions needed for this preview.
