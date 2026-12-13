import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { Miniflare } from "miniflare";
import { indexedDB as testIndexedDB } from "fake-indexeddb";
import { createIndexedDbDraftStore, createSharedSaveClient, sharedSaveEnabled } from "../client.js";

const store = () => {
  const map = new Map();
  return { put: async (k, v) => map.set(k, structuredClone(v)), get: async (k) => structuredClone(map.get(k)), clear: async (k) => map.delete(k) };
};

test("local Worker: shared game password, two sessions, conflict, assets and offline resume", async (t) => {
  const testPassword = randomBytes(32).toString("base64url");

  const mf = new Miniflare({ workers: [{
    name: "shared-save-test-worker",
    modules: true,
    scriptPath: new URL("../worker.js", import.meta.url).pathname,
    compatibilityDate: "2026-08-06",
    d1Databases: { DB: "shared-save-tests" },
    r2Buckets: ["ASSETS"],
    bindings: { EDIT_PASSWORD: testPassword },
  }] });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const schema = await readFile(new URL("../migrations/0001_schema.sql", import.meta.url), "utf8");
  for (const statement of schema.split(";").map((part) => part.trim()).filter(Boolean)) await db.prepare(statement).run();
  const base = "http://local.test";
  const api = async (path, init = {}) => mf.dispatchFetch(base + path, init);
  const makeClient = (password, drafts, fetchImpl = fetch) => createSharedSaveClient({ apiBase: base, passwordProvider: () => password, draftStore: drafts, fetchImpl });
  const clientA = makeClient(testPassword, store(), (url, init) => api(new URL(url).pathname, init));
  const clientB = makeClient(testPassword, store(), (url, init) => api(new URL(url).pathname, init));

  assert.equal((await clientB.read()).revision, 0, "play/read path does not require a password");
  assert.deepEqual(await (await api("/api/v1/games/monkeyisland7/edit-access")).json(), { configured: true });
  assert.equal((await api("/api/v1/games/monkeyisland7/state", { method: "PUT", body: "{}" })).status, 401, "anonymous write denied");
  assert.equal((await api("/api/v1/games/another-game/state", { method: "GET" })).status, 404, "other game is not exposed");
  assert.deepEqual(await clientA.checkEditPassword("incorrect-test-only"), { authorized: false, reason: "incorrect_password" }, "incorrect shared password denied");
  assert.deepEqual(await clientA.checkEditPassword(testPassword), { authorized: true }, "correct shared password accepted");
  const wrongKey = await api("/api/v1/games/monkeyisland7/state", { method: "PUT", headers: { "x-game-edit-key": "incorrect-test-only", "if-match": '"0"' }, body: "{}" });
  assert.equal(wrongKey.status, 401, "incorrect shared password cannot write");

  const migration = await clientA.migrate({ scenes: [{ id: "dock", walkAreas: [], actionZones: [] }], characters: [{ id: "guybrush" }], dialogues: {} });
  assert.equal(migration.migrated, true, "explicit first migration creates revision 1");
  assert.equal((await clientB.migrate({ scenes: [{ id: "old" }] })).migrated, false, "migration refuses a non-empty cloud state");
  assert.equal((await clientB.read()).revision, 1, "second session reads saved state");
  const staleA = await clientA.read();
  const staleB = await clientB.read();
  const first = await clientA.save({ scenes: [{ id: "dock", title: "A" }] }, staleA.revision);
  const conflict = await clientB.save({ scenes: [{ id: "dock", title: "B" }] }, staleB.revision);
  assert.equal(first.saved, true);
  assert.equal(conflict.conflict, true, "stale second session cannot overwrite revision");
  assert.equal((await clientB.read()).state.scenes[0].title, "A");
  const raceBase = await clientA.read();
  const race = await Promise.all([
    clientA.save({ scenes: [{ id: "dock", title: "concurrent A" }] }, raceBase.revision),
    clientB.save({ scenes: [{ id: "dock", title: "concurrent B" }] }, raceBase.revision),
  ]);
  assert.equal(race.filter((result) => result.saved).length, 1, "atomic compare-and-swap accepts one simultaneous writer");
  assert.equal(race.filter((result) => result.conflict).length, 1, "the simultaneous loser receives a conflict");

  const asset = new TextEncoder().encode("test-only-png-payload");
  const assetRef = await clientA.uploadAsset(asset, "image/png");
  assert.match(assetRef, /^sha256:[0-9a-f]{64}$/);
  assert.equal(await clientA.uploadAsset(asset, "image/png"), assetRef, "content-addressed upload deduplicates");
  const assetHash = assetRef.slice("sha256:".length);
  assert.equal((await api(`/api/v1/games/monkeyisland7/assets/${assetHash}`)).status, 200, "asset can be read by reference");
  const inline = await api("/api/v1/games/monkeyisland7/state", { method: "PUT", headers: { "x-game-edit-key": testPassword, "if-match": '"2"', "content-type": "application/json" }, body: JSON.stringify({ background: "data:image/png;base64,YQ==" }) });
  assert.equal(inline.status, 422, "state rejects inline base64 assets");
  const absentAsset = await api("/api/v1/games/monkeyisland7/state", { method: "PUT", headers: { "x-game-edit-key": testPassword, "if-match": '"2"', "content-type": "application/json" }, body: JSON.stringify({ background: { assetRef: `sha256:${"0".repeat(64)}` } }) });
  assert.equal(absentAsset.status, 422, "state cannot commit a missing object reference");
  const noKeyAssetWrite = await api(`/api/v1/games/monkeyisland7/assets/${assetHash}`, { method: "PUT", headers: { "content-type": "image/png" }, body: asset });
  assert.equal(noKeyAssetWrite.status, 401, "anonymous asset writes are denied too");

  let online = false;
  const pendingStore = createIndexedDbDraftStore(testIndexedDB);
  await pendingStore.clear("monkeyisland7");
  const intermittent = (url, init) => online ? api(new URL(url).pathname, init) : Promise.reject(new TypeError("offline"));
  const offlineClient = makeClient(testPassword, pendingStore, intermittent);
  const pending = await offlineClient.save({ scenes: [{ id: "dock", title: "offline draft" }] }, 3);
  assert.equal(pending.pending, true);
  assert.equal((await pendingStore.get("monkeyisland7")).status, "pending", "offline draft survives locally");
  online = true;
  const clientAfterReload = makeClient(testPassword, createIndexedDbDraftStore(testIndexedDB), intermittent);
  const resumed = await clientAfterReload.resume();
  assert.equal(resumed.resumed, true, "resume commits pending draft after connection returns");
  assert.equal((await clientB.read()).state.scenes[0].title, "offline draft");
  const revisions = await (await api("/api/v1/games/monkeyisland7/revisions")).json();
  assert.deepEqual(revisions.revisions.map((item) => item.revision), [4, 3, 2, 1], "committed revisions remain auditable");
  assert.equal((await api("/api/v1/games/monkeyisland7/revisions/1")).status, 200, "older immutable revision can be compared");
});

test("unconfigured preview allows public play reads but denies editing", async (t) => {
  const mf = new Miniflare({ workers: [{
    name: "shared-save-unconfigured-worker",
    modules: true,
    scriptPath: new URL("../worker.js", import.meta.url).pathname,
    compatibilityDate: "2026-08-06",
    d1Databases: { DB: "unconfigured-preview" },
    r2Buckets: ["ASSETS"],
  }] });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const schema = await readFile(new URL("../migrations/0001_schema.sql", import.meta.url), "utf8");
  for (const statement of schema.split(";").map((part) => part.trim()).filter(Boolean)) await db.prepare(statement).run();
  const base = "http://local.test";
  assert.equal((await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/state`)).status, 200);
  assert.deepEqual(await (await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/edit-access`)).json(), { configured: false });
  assert.equal((await mf.dispatchFetch(`${base}/api/v1/games/monkeyisland7/edit-access`, { method: "POST", body: JSON.stringify({ password: "" }) })).status, 503);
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
