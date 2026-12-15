const GAME_ID = "monkeyisland7";
const EDIT_COOKIE = "mi7_edit_session";
const EDIT_SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const MAX_STATE_BYTES = 2_000_000;
const MAX_ASSET_BYTES = 1_900_000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
});
const fail = (status, error, extra = {}, headers = {}) => json({ error, ...extra }, status, headers);

function cors(request, env) {
  const origin = request.headers.get("origin");
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || "");
  const allowed = local || Boolean(origin && env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN);
  return allowed ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, if-match", "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS", "access-control-max-age": "600", vary: "origin" } : {};
}

function withCors(response, headers) {
  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) merged.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}

async function passwordMatches(candidate, configured) {
  if (typeof candidate !== "string" || !candidate || typeof configured !== "string" || !configured) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(configured)),
  ]);
  const a = new Uint8Array(left), b = new Uint8Array(right);
  let mismatch = 0;
  for (let index = 0; index < a.length; index++) mismatch |= a[index] ^ b[index];
  return mismatch === 0;
}

function cookieValue(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator >= 0 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return "";
}

async function sessionHash(request) {
  const token = cookieValue(request, EDIT_COOKIE);
  return token && /^[a-f0-9]{64}$/.test(token) ? sha256(new TextEncoder().encode(token)) : null;
}

async function sessionIsValid(request, env) {
  const hash = await sessionHash(request);
  if (!hash) return false;
  const row = await env.DB.prepare("SELECT 1 FROM edit_sessions WHERE game_id = ? AND session_hash = ? AND expires_at > ?")
    .bind(GAME_ID, hash, new Date().toISOString()).first();
  return Boolean(row);
}

async function passwordAttemptLimit(request, env) {
  const now = Date.now();
  const bucketStart = Math.floor(now / LOGIN_WINDOW_MS) * LOGIN_WINDOW_MS;
  const address = request.headers.get("cf-connecting-ip") || "unknown";
  const clientBucketHash = await sha256(new TextEncoder().encode(`${GAME_ID}:${env.EDIT_PASSWORD}:${bucketStart}:${address}`));
  const row = await env.DB.prepare("SELECT attempts FROM edit_login_attempts WHERE game_id = ? AND client_bucket_hash = ? AND bucket_start = ?")
    .bind(GAME_ID, clientBucketHash, bucketStart).first();
  if ((row?.attempts || 0) >= MAX_LOGIN_ATTEMPTS) {
    const retryAfter = Math.max(1, Math.ceil((bucketStart + LOGIN_WINDOW_MS - now) / 1000));
    return { limited: fail(429, "password_attempts_limited", {}, { "retry-after": String(retryAfter) }) };
  }
  return { clientBucketHash, bucketStart };
}

async function recordFailedPasswordAttempt(env, bucket) {
  await env.DB.prepare(`INSERT INTO edit_login_attempts(game_id, client_bucket_hash, bucket_start, attempts)
    VALUES(?, ?, ?, 1)
    ON CONFLICT(game_id, client_bucket_hash, bucket_start)
    DO UPDATE SET attempts = edit_login_attempts.attempts + 1`)
    .bind(GAME_ID, bucket.clientBucketHash, bucket.bucketStart).run();
  await env.DB.prepare("DELETE FROM edit_login_attempts WHERE game_id = ? AND bucket_start < ?")
    .bind(GAME_ID, bucket.bucketStart - LOGIN_WINDOW_MS).run();
}

async function canEdit(request, env) {
  if (!env.EDIT_PASSWORD) return { error: fail(503, "editing_not_configured") };
  if (!await sessionIsValid(request, env)) return { error: fail(401, "game_edit_session_required") };
  return { editor: "shared-password-session" };
}

async function createEditSession(request, env) {
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = [...tokenBytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  const hash = await sha256(new TextEncoder().encode(token));
  const expiresAt = new Date(Date.now() + EDIT_SESSION_MAX_AGE * 1000).toISOString();
  await env.DB.prepare("DELETE FROM edit_sessions WHERE game_id = ? AND expires_at <= ?").bind(GAME_ID, new Date().toISOString()).run();
  await env.DB.prepare("INSERT INTO edit_sessions(game_id, session_hash, expires_at, created_at) VALUES(?, ?, ?, ?)")
    .bind(GAME_ID, hash, expiresAt, new Date().toISOString()).run();
  const cookie = `${EDIT_COOKIE}=${token}; Max-Age=${EDIT_SESSION_MAX_AGE}; Path=/api/v1/games/${GAME_ID}; Secure; HttpOnly; SameSite=Strict`;
  return withCors(json({ authorized: true }, 200, { "set-cookie": cookie }), cors(request, env));
}

function containsInlineAsset(value) {
  if (typeof value === "string") return /^data:(image|audio|video)\//i.test(value);
  if (Array.isArray(value)) return value.some(containsInlineAsset);
  if (value && typeof value === "object") return Object.values(value).some(containsInlineAsset);
  return false;
}

function containsPersonalSaveData(value) {
  if (Array.isArray(value)) return value.some(containsPersonalSaveData);
  if (!value || typeof value !== "object") return false;
  for (const [key, child] of Object.entries(value)) {
    if (/(save|playthrough|checkpoint|playerstate|gamestate|playerprogress|gameprogress)/i.test(key)) return true;
    if (containsPersonalSaveData(child)) return true;
  }
  return false;
}

async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function isAssetReference(value) {
  if (Array.isArray(value)) return value.every(isAssetReference);
  if (!value || typeof value !== "object") return true;
  for (const [key, child] of Object.entries(value)) {
    if (["asset", "assetRef", "assetKey"].includes(key) && typeof child === "string" && !/^sha256:[a-f0-9]{64}$/.test(child)) return false;
    if (!isAssetReference(child)) return false;
  }
  return true;
}

function collectAssetReferences(value, found = new Set()) {
  if (Array.isArray(value)) for (const child of value) collectAssetReferences(child, found);
  else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
    if (["asset", "assetRef", "assetKey"].includes(key) && typeof child === "string" && child.startsWith("sha256:")) found.add(child.slice(7));
    collectAssetReferences(child, found);
  }
  return found;
}


const PAGES_ORIGIN = "https://adventure-studio.pages.dev";
const STATIC_REQUEST_HEADERS = ["accept", "if-none-match", "if-modified-since", "range"];

export async function proxyStaticPage(request, fetchImpl = fetch) {
  const source = new URL(request.url);
  if (source.pathname.startsWith("/api/")) return fail(404, "not_found");
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "method_not_allowed", {}, { allow: "GET, HEAD" });
  }

  const target = new URL(PAGES_ORIGIN);
  target.pathname = source.pathname;
  target.search = source.search;
  const headers = new Headers();
  for (const name of STATIC_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  let upstream;
  try {
    upstream = await fetchImpl(new Request(target, { method: request.method, headers, redirect: "manual" }));
  } catch {
    return fail(502, "static_upstream_unavailable");
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete("set-cookie");
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = responseHeaders.get("location");
    if (location) {
      let redirected;
      try { redirected = new URL(location, target); } catch { return fail(502, "static_redirect_blocked"); }
      if (redirected.origin !== PAGES_ORIGIN) return fail(502, "static_redirect_blocked");
      responseHeaders.set("location", redirected.pathname + redirected.search + redirected.hash);
    }
  }
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = cors(request, env);
    if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }), corsHeaders);
    if (!url.pathname.startsWith("/api/")) return withCors(await proxyStaticPage(request), corsHeaders);
    const match = /^\/api\/v1\/games\/([a-z0-9-]+)\/(state|edit-access|revisions(?:\/(\d+))?|assets\/([a-f0-9]{64}))$/.exec(url.pathname);
    if (!match) return withCors(fail(404, "not_found"), corsHeaders);
    const [, gameId, resource, revisionPath, assetHash] = match;
    if (gameId !== GAME_ID) return withCors(fail(404, "game_not_found"), corsHeaders);
    if (resource === "edit-access" && request.method === "GET") return withCors(json({ configured: Boolean(env.EDIT_PASSWORD), authorized: Boolean(env.EDIT_PASSWORD) && await sessionIsValid(request, env) }), corsHeaders);
    if (resource === "edit-access" && request.method === "POST") {
      if (!env.EDIT_PASSWORD) return withCors(fail(503, "editing_not_configured"), corsHeaders);
      let body;
      try { body = await request.json(); } catch { return withCors(fail(400, "invalid_json"), corsHeaders); }
      if (typeof body?.password !== "string" || body.password.length > 256) {
        return withCors(fail(401, "game_password_incorrect"), corsHeaders);
      }
      const bucket = await passwordAttemptLimit(request, env);
      if (bucket.limited) return withCors(bucket.limited, corsHeaders);
      if (!await passwordMatches(body.password, env.EDIT_PASSWORD)) {
        await recordFailedPasswordAttempt(env, bucket);
        return withCors(fail(401, "game_password_incorrect"), corsHeaders);
      }
      return createEditSession(request, env);
    }
    if (resource === "edit-access" && request.method === "DELETE") {
      const hash = await sessionHash(request);
      if (hash) await env.DB.prepare("DELETE FROM edit_sessions WHERE game_id = ? AND session_hash = ?").bind(GAME_ID, hash).run();
      const cookie = `${EDIT_COOKIE}=; Max-Age=0; Path=/api/v1/games/${GAME_ID}; Secure; HttpOnly; SameSite=Strict`;
      return withCors(json({ authorized: false }, 200, { "set-cookie": cookie }), corsHeaders);
    }
    if (resource === "state" && request.method === "GET") {
      const row = await env.DB.prepare("SELECT s.revision, r.state_json, r.state_sha256 FROM game_state s JOIN game_revisions r ON r.game_id = s.game_id AND r.revision = s.revision WHERE s.game_id = ?")
        .bind(gameId).first();
      if (!row) return withCors(json({ gameId, revision: 0, state: null }), corsHeaders);
      return withCors(json({ gameId, revision: row.revision, state: JSON.parse(row.state_json), sha256: row.state_sha256 }), corsHeaders);
    }
    if (resource === "revisions" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT revision, state_sha256 AS sha256, created_at AS createdAt FROM game_revisions WHERE game_id = ? ORDER BY revision DESC LIMIT 100").bind(gameId).all();
      return withCors(json({ gameId, revisions: rows.results || [] }), corsHeaders);
    }
    if (revisionPath && request.method === "GET") {
      const row = await env.DB.prepare("SELECT state_json, state_sha256 FROM game_revisions WHERE game_id = ? AND revision = ?").bind(gameId, Number(revisionPath)).first();
      if (!row) return withCors(fail(404, "revision_not_found"), corsHeaders);
      return withCors(json({ gameId, revision: Number(revisionPath), state: JSON.parse(row.state_json), sha256: row.state_sha256 }), corsHeaders);
    }
    if (resource.startsWith("assets/") && request.method === "GET") {
      const asset = await env.DB.prepare("SELECT mime_type, bytes FROM game_assets WHERE game_id = ? AND sha256 = ?").bind(gameId, assetHash).first();
      if (!asset) return withCors(fail(404, "asset_not_found"), corsHeaders);
      return withCors(new Response(asset.bytes, { headers: { "content-type": asset.mime_type, "cache-control": "public, max-age=31536000, immutable" } }), corsHeaders);
    }
    if (request.method !== "PUT") return withCors(fail(405, "method_not_allowed"), corsHeaders);
    const permission = await canEdit(request, env);
    if (permission.error) return withCors(permission.error, corsHeaders);
    if (resource.startsWith("assets/")) {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_ASSET_BYTES) return withCors(fail(413, "asset_size_invalid"), corsHeaders);
      const type = request.headers.get("content-type") || "";
      if (!/^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|webm|mp4))$/.test(type)) return withCors(fail(415, "asset_type_invalid"), corsHeaders);
      if (await sha256(bytes) !== assetHash) return withCors(fail(422, "asset_hash_mismatch"), corsHeaders);
      const prior = await env.DB.prepare("SELECT byte_length, mime_type FROM game_assets WHERE game_id = ? AND sha256 = ?").bind(gameId, assetHash).first();
      if (!prior) {
        await env.DB.prepare("INSERT INTO game_assets(game_id, sha256, mime_type, byte_length, bytes, created_at) VALUES(?, ?, ?, ?, ?, ?)")
          .bind(gameId, assetHash, type, bytes.length, bytes, new Date().toISOString()).run();
      }
      return withCors(json({ asset: `sha256:${assetHash}`, deduplicated: Boolean(prior) }), corsHeaders);
    }
    const ifMatch = request.headers.get("if-match");
    const expectedRevision = ifMatch === "*" ? NaN : Number(ifMatch?.replace(/^W\//, "").replaceAll('"', ""));
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return withCors(fail(428, "if_match_revision_required"), corsHeaders);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_STATE_BYTES) return withCors(fail(413, "state_size_invalid"), corsHeaders);
    let state;
    try { state = JSON.parse(new TextDecoder().decode(bytes)); } catch { return withCors(fail(400, "invalid_json"), corsHeaders); }
    if (state?.schemaVersion !== 1 || state.gameId !== GAME_ID || state.projectNode?.id !== "game-2f777638-936f-4a50-94c3-38369f415d19" || state.game?.id !== state.projectNode.id || containsPersonalSaveData(state)) return withCors(fail(422, "mi7_project_snapshot_required"), corsHeaders);
    if (containsInlineAsset(state) || !isAssetReference(state)) return withCors(fail(422, "state_must_use_asset_references"), corsHeaders);
    for (const hash of collectAssetReferences(state)) {
      const asset = await env.DB.prepare("SELECT 1 FROM game_assets WHERE game_id = ? AND sha256 = ?").bind(gameId, hash).first();
      if (!asset) return withCors(fail(422, "asset_reference_missing", { asset: `sha256:${hash}` }), corsHeaders);
    }
    const current = await env.DB.prepare("SELECT revision FROM game_state WHERE game_id = ?").bind(gameId).first();
    const revision = current?.revision || 0;
    if (revision !== expectedRevision) return withCors(fail(409, "revision_conflict", { currentRevision: revision }), corsHeaders);
    const nextRevision = revision + 1;
    const stateHash = await sha256(bytes);
    const stateJson = new TextDecoder().decode(bytes);
    const updatedAt = new Date().toISOString();
    const [revisionInsert, stateUpdate] = await env.DB.batch([
      env.DB.prepare(`INSERT INTO game_revisions(game_id, revision, state_json, state_sha256, created_at)
        SELECT ?, ?, ?, ?, ? WHERE COALESCE((SELECT revision FROM game_state WHERE game_id = ?), 0) = ?`)
        .bind(gameId, nextRevision, stateJson, stateHash, updatedAt, gameId, revision),
      env.DB.prepare(`INSERT INTO game_state(game_id, revision, updated_at)
        SELECT ?, ?, ? WHERE changes() = 1
        ON CONFLICT(game_id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at
        WHERE game_state.revision = ?`)
        .bind(gameId, nextRevision, updatedAt, revision),
    ]);
    if (!revisionInsert.meta?.changes || !stateUpdate.meta?.changes) {
      return withCors(fail(409, "revision_conflict", { currentRevision: (await env.DB.prepare("SELECT revision FROM game_state WHERE game_id = ?").bind(gameId).first())?.revision || 0 }), corsHeaders);
    }
    return withCors(json({ gameId, revision: nextRevision, sha256: stateHash }), corsHeaders);
  },
};
