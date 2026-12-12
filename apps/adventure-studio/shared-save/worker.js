const GAME_ID = "monkeyisland7";
const MAX_STATE_BYTES = 2_000_000;
const MAX_ASSET_BYTES = 20_000_000;

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
});
const fail = (status, error, extra = {}, headers = {}) => json({ error, ...extra }, status, headers);

function cors(request, env) {
  const origin = request.headers.get("origin");
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || "");
  const allowed = local || Boolean(origin && env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN);
  return allowed ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, content-type, if-match", "access-control-allow-methods": "GET, PUT, OPTIONS", "access-control-max-age": "600", vary: "origin" } : {};
}

function withCors(response, headers) {
  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) merged.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}

function decodeBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

async function verifyAccess(request, env) {
  const token = /^Bearer ([^ ]+)$/.exec(request.headers.get("authorization") || "")?.[1] || request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_ISSUER || !env.ACCESS_AUDIENCE || !env.ACCESS_JWKS_URL) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
    if (header.alg !== "RS256" || !header.kid || claims.iss !== env.ACCESS_ISSUER ||
        !(Array.isArray(claims.aud) ? claims.aud.includes(env.ACCESS_AUDIENCE) : claims.aud === env.ACCESS_AUDIENCE) ||
        typeof claims.sub !== "string" || !claims.sub || typeof claims.exp !== "number" || claims.exp <= Date.now() / 1000 ||
        (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > Date.now() / 1000))) return null;
    const response = await fetch(env.ACCESS_JWKS_URL, { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const jwks = await response.json();
    const jwk = jwks.keys?.find((candidate) => candidate.kid === header.kid && candidate.kty === "RSA");
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decodeBase64Url(parts[2]), signed) ? claims : null;
  } catch { return null; }
}

async function canEdit(request, env, gameId) {
  const claims = await verifyAccess(request, env);
  if (!claims) return { error: fail(401, "editor_authentication_required") };
  const allowed = await env.DB.prepare("SELECT 1 FROM game_editors WHERE game_id = ? AND subject = ?")
    .bind(gameId, claims.sub).first();
  return allowed ? { subject: claims.sub } : { error: fail(403, "game_edit_denied") };
}

function containsInlineAsset(value) {
  if (typeof value === "string") return /^data:(image|audio|video)\//i.test(value);
  if (Array.isArray(value)) return value.some(containsInlineAsset);
  if (value && typeof value === "object") return Object.values(value).some(containsInlineAsset);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = cors(request, env);
    if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }), corsHeaders);
    const match = /^\/api\/v1\/games\/([a-z0-9-]+)\/(state|revisions(?:\/(\d+))?|assets\/([a-f0-9]{64}))$/.exec(url.pathname);
    if (!match) return withCors(fail(404, "not_found"), corsHeaders);
    const [, gameId, resource, revisionPath, assetHash] = match;
    if (gameId !== GAME_ID) return withCors(fail(404, "game_not_found"), corsHeaders);
    if (resource === "state" && request.method === "GET") {
      const row = await env.DB.prepare("SELECT revision, state_key, state_sha256 FROM game_state WHERE game_id = ?")
        .bind(gameId).first();
      if (!row) return withCors(json({ gameId, revision: 0, state: null }), corsHeaders);
      const object = await env.ASSETS.get(row.state_key);
      if (!object) return withCors(fail(500, "state_object_missing"), corsHeaders);
      return withCors(json({ gameId, revision: row.revision, state: await object.json(), sha256: row.state_sha256 }), corsHeaders);
    }
    if (resource === "revisions" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT revision, state_sha256 AS sha256, created_at AS createdAt FROM game_revisions WHERE game_id = ? ORDER BY revision DESC LIMIT 100").bind(gameId).all();
      return withCors(json({ gameId, revisions: rows.results || [] }), corsHeaders);
    }
    if (revisionPath && request.method === "GET") {
      const row = await env.DB.prepare("SELECT state_key, state_sha256 FROM game_revisions WHERE game_id = ? AND revision = ?").bind(gameId, Number(revisionPath)).first();
      if (!row) return withCors(fail(404, "revision_not_found"), corsHeaders);
      const object = await env.ASSETS.get(row.state_key);
      if (!object) return withCors(fail(500, "revision_object_missing"), corsHeaders);
      return withCors(json({ gameId, revision: Number(revisionPath), state: await object.json(), sha256: row.state_sha256 }), corsHeaders);
    }
    if (resource.startsWith("assets/") && request.method === "GET") {
      const object = await env.ASSETS.get(`games/${gameId}/assets/${assetHash}`);
      if (!object) return withCors(fail(404, "asset_not_found"), corsHeaders);
      return withCors(new Response(object.body, { headers: { "content-type": object.httpMetadata?.contentType || "application/octet-stream", "cache-control": "public, max-age=31536000, immutable" } }), corsHeaders);
    }
    if (request.method !== "PUT") return withCors(fail(405, "method_not_allowed"), corsHeaders);
    const permission = await canEdit(request, env, gameId);
    if (permission.error) return withCors(permission.error, corsHeaders);
    if (resource.startsWith("assets/")) {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_ASSET_BYTES) return withCors(fail(413, "asset_size_invalid"), corsHeaders);
      const type = request.headers.get("content-type") || "";
      if (!/^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|webm|mp4))$/.test(type)) return withCors(fail(415, "asset_type_invalid"), corsHeaders);
      if (await sha256(bytes) !== assetHash) return withCors(fail(422, "asset_hash_mismatch"), corsHeaders);
      const key = `games/${gameId}/assets/${assetHash}`;
      if (!await env.ASSETS.head(key)) await env.ASSETS.put(key, bytes, { httpMetadata: { contentType: type } });
      return withCors(json({ asset: `sha256:${assetHash}`, deduplicated: true }), corsHeaders);
    }
    const ifMatch = request.headers.get("if-match");
    const expectedRevision = ifMatch === "*" ? NaN : Number(ifMatch?.replace(/^W\//, "").replaceAll('"', ""));
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return withCors(fail(428, "if_match_revision_required"), corsHeaders);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_STATE_BYTES) return withCors(fail(413, "state_size_invalid"), corsHeaders);
    let state;
    try { state = JSON.parse(new TextDecoder().decode(bytes)); } catch { return withCors(fail(400, "invalid_json"), corsHeaders); }
    if (containsInlineAsset(state) || !isAssetReference(state)) return withCors(fail(422, "state_must_use_asset_references"), corsHeaders);
    for (const hash of collectAssetReferences(state)) if (!await env.ASSETS.head(`games/${gameId}/assets/${hash}`)) return withCors(fail(422, "asset_reference_missing", { asset: `sha256:${hash}` }), corsHeaders);
    const current = await env.DB.prepare("SELECT revision FROM game_state WHERE game_id = ?").bind(gameId).first();
    const revision = current?.revision || 0;
    if (revision !== expectedRevision) return withCors(fail(409, "revision_conflict", { currentRevision: revision }), corsHeaders);
    const nextRevision = revision + 1;
    const stateHash = await sha256(bytes);
    const key = `games/${gameId}/revisions/${nextRevision}-${stateHash}.json`;
    await env.ASSETS.put(key, bytes, { httpMetadata: { contentType: "application/json" } });
    const updatedAt = new Date().toISOString();
    const [result] = await env.DB.batch([env.DB.prepare(`INSERT INTO game_state(game_id, revision, state_key, state_sha256, updated_at)
      VALUES(?, ?, ?, ?, ?) ON CONFLICT(game_id) DO UPDATE SET revision=excluded.revision,
      state_key=excluded.state_key, state_sha256=excluded.state_sha256, updated_at=excluded.updated_at
      WHERE game_state.revision = ?`)
      .bind(gameId, nextRevision, key, stateHash, updatedAt, revision),
      env.DB.prepare(`INSERT INTO game_revisions(game_id, revision, state_key, state_sha256, editor_subject, created_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS(SELECT 1 FROM game_state WHERE game_id = ? AND revision = ?)
      AND NOT EXISTS(SELECT 1 FROM game_revisions WHERE game_id = ? AND revision = ?)`)
      .bind(gameId, nextRevision, key, stateHash, permission.subject, updatedAt, gameId, nextRevision, gameId, nextRevision)]);
    if (!result.meta?.changes) return withCors(fail(409, "revision_conflict", { currentRevision: (await env.DB.prepare("SELECT revision FROM game_state WHERE game_id = ?").bind(gameId).first())?.revision || 0 }), corsHeaders);
    return withCors(json({ gameId, revision: nextRevision, sha256: stateHash }), corsHeaders);
  },
};
