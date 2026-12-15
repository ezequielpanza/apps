import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { Miniflare } from "miniflare";
import { indexedDB as testIndexedDB } from "fake-indexeddb";
import worker, { proxyStaticPage } from "../worker.js";
import { createIndexedDbDraftStore, createSharedSaveClient, sharedSaveEnabled } from "../client.js";

const GAME_NODE_ID = "game-2f777638-936f-4a50-94c3-38369f415d19";
const store = () => {
  const map = new Map();
  return { put: async (k, v) => map.set(k, structuredClone(v)), get: async (k) => structuredClone(map.get(k)), clear: async (k) => map.delete(k) };
};

async function applySchema(db) {
  for (const name of ["0001_schema.sql", "0002_edit_sessions.sql", "0003_edit_login_attempts.sql"]) {
    const schema = await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8");
    for (const statement of schema.split(";").map((part) => part.trim()).filter(Boolean)) await db.prepare(statement).run();
  }
}

function sessionFetch(api) {
  let cookie = "";
  let lastSetCookie = "";
  const fetchImpl = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (cookie) headers.set("cookie", cookie);
    const response = await api(new URL(url).pathname, { ...init, headers });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) { lastSetCookie = setCookie; cookie = setCookie.split(";")[0]; }
    return response;
  };
  return { fetchImpl, cookie: () => cookie, lastSetCookie: () => lastSetCookie };
}


test("preview Worker proxies only safe static GET/HEAD requests and keeps API same-origin", async () => {
  const previousFetch = globalThis.fetch;
  let forwarded;
  try {
    globalThis.fetch = async (input) => {
      forwarded = input instanceof Request ? input : new Request(input);
      return new Response("static page", { status: 200, headers: { "set-cookie": "upstream=ignored" } });
    };
    const page = await worker.fetch(new Request(
      "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev/monkeyisland7/?sharedSave=1",
      { headers: { cookie: "mi7_edit_session=do-not-forward", authorization: "Bearer do-not-forward", accept: "text/html" } },
    ), {});
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "static page");
    assert.equal(forwarded.url, "https://adventure-studio.pages.dev/monkeyisland7/?sharedSave=1");
    assert.equal(forwarded.headers.get("cookie"), null);
    assert.equal(forwarded.headers.get("authorization"), null);
    assert.equal(forwarded.headers.get("accept"), "text/html");
    assert.equal(page.headers.get("set-cookie"), null);

    const deniedMethod = await worker.fetch(new Request(
      "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev/monkeyisland7/",
      { method: "POST" },
    ), {});
    assert.equal(deniedMethod.status, 405);

    const externalRedirect = await proxyStaticPage(new Request(
      "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev/monkeyisland7/",
    ), async () => new Response(null, { status: 302, headers: { location: "https://example.org/redirect" } }));
    assert.equal(externalRedirect.status, 502);

    globalThis.fetch = async () => { throw new Error("API requests must not reach Pages"); };
    const state = await worker.fetch(new Request(
      "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev/api/v1/games/monkeyisland7/state",
    ), { DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } });
    assert.equal(state.status, 200);
    assert.equal((await state.json()).revision, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("local Worker: persistent per-game sessions, complete revisions, conflict, assets and offline resume", async (t) => {
  const testPassword = randomBytes(32).toString("base64url");
  const mf = new Miniflare({ workers: [{ name: "mi7-cookie-session-test", modules: true, scriptPath: new URL("../worker.js", import.meta.url).pathname, compatibilityDate: "2026-08-06", d1Databases: { DB: "mi7-cookie-sessions" }, bindings: { EDIT_PASSWORD: testPassword } }] });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  await applySchema(db);
  const base = "http://local.test";
  const api = async (path, init = {}) => mf.dispatchFetch(base + path, init);
  const makeClient = (session, drafts = store()) => createSharedSaveClient({ apiBase: base, draftStore: drafts, fetchImpl: session.fetchImpl });
  const sessionA = sessionFetch(api), sessionB = sessionFetch(api), cleanSession = sessionFetch(api);
  const clientA = makeClient(sessionA), clientB = makeClient(sessionB), cleanClient = makeClient(cleanSession);
  const stateUrl = "/api/v1/games/monkeyisland7/state";

  assert.equal((await cleanClient.read()).revision, 0, "play/read is public");
  assert.deepEqual(await cleanClient.editStatus(), { configured: true, authorized: false, available: true });
  assert.equal((await api(stateUrl, { method: "PUT", headers: { "if-match": '"0"' }, body: "{}" })).status, 401, "write without a session is denied");
  assert.equal((await api("/api/v1/games/another-game/state")).status, 404, "other games are not exposed");
  assert.deepEqual(await clientA.checkEditPassword("incorrect-test-only"), { authorized: false, reason: "incorrect_password" });
  assert.equal(sessionA.cookie(), "", "incorrect password did not create a session");
  assert.deepEqual(await clientA.checkEditPassword(testPassword), { authorized: true }, "correct shared password creates a server session");
  assert.match(sessionA.lastSetCookie(), /Secure; HttpOnly; SameSite=Strict/);
  assert.match(sessionA.lastSetCookie(), /Max-Age=2592000/);
  assert.match(sessionA.lastSetCookie(), /Path=\/api\/v1\/games\/monkeyisland7/);
  assert.match(sessionA.cookie(), /^mi7_edit_session=[a-f0-9]{64}$/);
  assert.notEqual(sessionA.cookie().slice("mi7_edit_session=".length), testPassword, "cookie contains opaque random token, not password");
  const storedSession = await db.prepare("SELECT session_hash FROM edit_sessions WHERE game_id = ?").bind("monkeyisland7").first();
  assert.match(storedSession.session_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(storedSession.session_hash, sessionA.cookie().slice("mi7_edit_session=".length), "D1 stores only a hash of the session token");
  assert.deepEqual(await clientA.editStatus(), { configured: true, authorized: true, available: true });
  assert.deepEqual(await cleanClient.editStatus(), { configured: true, authorized: false, available: true }, "clean profile can read but has no edit session");

  const asset = new TextEncoder().encode("test-only-png-payload");
  const assetRef = await clientA.uploadAsset(asset, "image/png");
  assert.match(assetRef, /^sha256:[0-9a-f]{64}$/);
  assert.equal(await clientA.uploadAsset(asset, "image/png"), assetRef, "asset upload is content-addressed and deduplicated");
  const rooms = Object.fromEntries(["jail", "passage", "quay", "customs"].map((id, index) => [id, {
    id, backgrounds: [{ assetKey: assetRef, assetRef }], walkAreas: [{ id: `floor-${id}`, points: [{ x: 0, y: index }, { x: 10, y: 20 }, { x: 30, y: 20 }] }],
    depthScaling: { enabled: true, farY: 20, nearY: 90, farScale: 45, nearScale: 100 }, playerStart: { x: 10, y: 20 },
    characterPlacements: [{ characterId: "guybrush", x: 5, y: 18, scale: 1 }],
    actionZones: [{ id: `exit-${id}`, actionType: "change-room", targetRoomId: ["passage", "jail", "customs", "quay"][index], targetHotspotId: `return-${id}`, points: [{ x: 1, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 8 }] }],
  }]));
  const completeSnapshot = { schemaVersion: 1, gameId: "monkeyisland7", projectNode: { id: GAME_NODE_ID, kind: "item", label: "Monkey Island 7", children: [{ id: "settings", kind: "settings" }] }, game: {
    id: GAME_NODE_ID, type: "adventure", settings: { width: 1920, height: 1080 }, rooms,
    characters: { guybrush: { id: "guybrush", animations: { stand: assetRef, walk: assetRef, talk: assetRef }, mirrorHorizontal: false } },
    inventory: { key: { id: "key", logical: true, visibleInPouch: false } },
    dialogues: { guard: { name: "Guard", steps: [{ text: "Test line", condition: { flag: "tide-low" }, setFlag: "guard-spoken" }] } },
    flags: { "tide-low": true, "guard-spoken": false }, conditions: { customsOpen: { all: ["tide-low"] } }, editProgress: { selectedScene: "passage", changedAtRevision: 0 }, audio: {},
  } };
  const migration = await clientA.migrate(completeSnapshot);
  assert.equal(migration.migrated, true, "explicit migration creates revision 1");
  const reopenedSameProfile = makeClient(sessionFetchFromCookie(api, sessionA.cookie()));
  assert.deepEqual(await reopenedSameProfile.editStatus(), { configured: true, authorized: true, available: true }, "a fresh client on the same profile reuses the HttpOnly session cookie");
  assert.deepEqual((await reopenedSameProfile.read()).state, completeSnapshot, "revision restores complete MI7 edit state and asset refs");
  assert.equal((await cleanClient.read()).revision, 1, "clean profile reads the same cloud revision");
  const deniedCleanWrite = await api(stateUrl, { method: "PUT", headers: { "if-match": '"1"', "content-type": "application/json" }, body: JSON.stringify(completeSnapshot) });
  assert.equal(deniedCleanWrite.status, 401, "clean profile cannot write without unlocking");
  assert.equal((await api(stateUrl, { method: "PUT", headers: { cookie: sessionA.cookie(), "if-match": '"1"', "content-type": "application/json" }, body: JSON.stringify({ ...completeSnapshot, game: { ...completeSnapshot.game, personalSaves: [{ slot: 1 }] } }) })).status, 422, "personal playthrough saves are excluded");
  assert.equal((await clientB.migrate({ ...completeSnapshot, game: { ...completeSnapshot.game, id: "stale" } })).migrated, false, "second migration refuses a non-empty cloud");

  assert.deepEqual(await clientB.checkEditPassword(testPassword), { authorized: true });
  const staleA = await clientA.read(), staleB = await clientB.read();
  const first = await clientA.save({ ...completeSnapshot, game: { ...completeSnapshot.game, flags: { ...completeSnapshot.game.flags, "tide-low": false } } }, staleA.revision);
  const conflict = await clientB.save(completeSnapshot, staleB.revision);
  assert.equal(first.saved, true);
  assert.equal(conflict.conflict, true, "stale session cannot overwrite a newer revision");
  assert.equal((await cleanClient.read()).state.game.flags["tide-low"], false);

  const assetHash = assetRef.slice(7);
  assert.equal((await api(`/api/v1/games/monkeyisland7/assets/${assetHash}`)).status, 200, "asset read is public");
  assert.equal((await api(`/api/v1/games/monkeyisland7/assets/${assetHash}`, { method: "PUT", headers: { "content-type": "image/png" }, body: asset })).status, 401, "anonymous asset write denied");
  assert.equal((await api(stateUrl, { method: "PUT", headers: { cookie: sessionA.cookie(), "if-match": '"2"', "content-type": "application/json" }, body: JSON.stringify({ ...completeSnapshot, game: { ...completeSnapshot.game, background: "data:image/png;base64,YQ==" } }) })).status, 422, "inline base64 assets rejected");

  let online = false;
  const pendingStore = createIndexedDbDraftStore(testIndexedDB);
  await pendingStore.clear("monkeyisland7");
  const intermittent = (url, init) => online ? sessionA.fetchImpl(url, init) : Promise.reject(new TypeError("offline"));
  const offlineClient = createSharedSaveClient({ apiBase: base, draftStore: pendingStore, fetchImpl: intermittent });
  const pending = await offlineClient.save({ ...completeSnapshot, game: { ...completeSnapshot.game, editProgress: { step: "offline-pending" } } }, 2);
  assert.equal(pending.pending, true);
  assert.equal((await pendingStore.get("monkeyisland7")).status, "pending", "offline draft stays local and pending");
  online = true;
  const clientAfterReload = createSharedSaveClient({ apiBase: base, draftStore: createIndexedDbDraftStore(testIndexedDB), fetchImpl: intermittent });
  const resumed = await clientAfterReload.resume();
  assert.equal(resumed.resumed, true, "pending draft resumes after connectivity returns in the same authorized profile");
  assert.equal((await cleanClient.read()).state.game.editProgress.step, "offline-pending");
  const revisions = await (await api("/api/v1/games/monkeyisland7/revisions")).json();
  assert.deepEqual(revisions.revisions.map(item => item.revision), [3, 2, 1]);
  assert.equal((await api("/api/v1/games/monkeyisland7/revisions/1")).status, 200);
  assert.deepEqual(await reopenedSameProfile.clearEditSession(), { authorized: false });
  assert.deepEqual(await reopenedSameProfile.editStatus(), { configured: true, authorized: false, available: true }, "closing the session revokes the persistent browser permission");
});

function sessionFetchFromCookie(api, initialCookie) {
  let cookie = initialCookie;
  const fetchImpl = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (cookie) headers.set("cookie", cookie);
    const response = await api(new URL(url).pathname, { ...init, headers });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    return response;
  };
  return { fetchImpl, cookie: () => cookie, lastSetCookie: () => "" };
}

test("unconfigured preview leaves public reads available and denies edit sessions and writes", async (t) => {
  const mf = new Miniflare({ workers: [{ name: "unconfigured-mi7-session-test", modules: true, scriptPath: new URL("../worker.js", import.meta.url).pathname, compatibilityDate: "2026-08-06", d1Databases: { DB: "unconfigured-mi7-session" } }] });
  t.after(() => mf.dispose());
  await applySchema(await mf.getD1Database("DB"));
  const base = "http://local.test";
  assert.equal((await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/state`)).status, 200);
  assert.deepEqual(await (await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/edit-access`)).json(), { configured: false, authorized: false });
  assert.equal((await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/edit-access`, { method: "POST", body: JSON.stringify({ password: "test" }) })).status, 503);
  assert.equal((await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/state`, { method: "PUT", headers: { "if-match": '"0"' }, body: "{}" })).status, 503);
});

test("preview gate is opt-in and excludes production", () => {
  assert.equal(sharedSaveEnabled({ hostname: "localhost", search: "?sharedSave=1" }), true);
  assert.equal(sharedSaveEnabled({ hostname: "localhost", search: "" }), false);
  assert.equal(sharedSaveEnabled({ hostname: "adventure-studio-shared-save-preview.account.workers.dev", search: "?sharedSave=1" }), true);
  assert.equal(sharedSaveEnabled({ hostname: "adventure-studio.pages.dev", search: "?sharedSave=1" }), false);
  assert.equal(sharedSaveEnabled({ hostname: "evil-adventure-studio-shared-save-preview.account.workers.dev", search: "?sharedSave=1" }), false);
});

test("offline pending draft persists across a clean client instance", async () => {
  const draftsA = createIndexedDbDraftStore(testIndexedDB);
  await draftsA.put("monkeyisland7", { state: { game: { scenes: ["new"] } }, baseRevision: 9, status: "pending", updatedAt: 100 });
  const draftsB = createIndexedDbDraftStore(testIndexedDB);
  assert.deepEqual(await draftsB.get("monkeyisland7"), { state: { game: { scenes: ["new"] } }, baseRevision: 9, status: "pending", updatedAt: 100 });
});

test("preview password rejects anonymous attempts and throttles repeated guesses per client", async (t) => {
  const password = "isolated-preview-test-only";
  const mf = new Miniflare({ workers: [{
    name: "mi7-login-throttle-test", modules: true,
    scriptPath: new URL("../worker.js", import.meta.url).pathname,
    compatibilityDate: "2026-08-06", d1Databases: { DB: "mi7-login-throttle" },
    bindings: { EDIT_PASSWORD: password },
  }] });
  t.after(() => mf.dispose());
  await applySchema(await mf.getD1Database("DB"));
  const url = "http://local.test/api/v1/games/monkeyisland7/edit-access";
  const headers = ip => ({ "content-type": "application/json", "cf-connecting-ip": ip });
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await mf.dispatchFetch(url, {
      method: "POST", headers: headers("192.0.2.10"),
      body: JSON.stringify({ password: "wrong-password" }),
    });
    assert.equal(response.status, 401);
  }
  const throttled = await mf.dispatchFetch(url, {
    method: "POST", headers: headers("192.0.2.10"),
    body: JSON.stringify({ password }),
  });
  assert.equal(throttled.status, 429);
  assert.ok(Number(throttled.headers.get("retry-after")) > 0);

  const separateClient = await mf.dispatchFetch(url, {
    method: "POST", headers: headers("192.0.2.11"),
    body: JSON.stringify({ password }),
  });
  assert.equal(separateClient.status, 200);
  assert.match(separateClient.headers.get("set-cookie"), /Secure; HttpOnly; SameSite=Strict/);
});
