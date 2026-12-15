import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadAuthoritativeProject } from "../../monkeyisland7/cloud-project.js";

const GAME_ID = "game-2f777638-936f-4a50-94c3-38369f415d19";
const PROJECT_URL = new URL("../../monkeyisland7/monkeyisland7.asproject.json", import.meta.url);
const PREVIEW_ORIGIN = "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev";

function gameNode(tree) {
  for (const node of tree || []) {
    if (node?.id === GAME_ID) return node;
    const found = gameNode(node?.children);
    if (found) return found;
  }
  return null;
}
function snapshotFrom(project) {
  const game = structuredClone(project.resources.games[GAME_ID]);
  let index = 0;
  for (const room of Object.values(game.rooms)) for (const background of room.backgrounds || []) {
    const hash = (++index).toString(16).padStart(64, "0");
    background.assetRef = `sha256:${hash}`;
    background.sourceUrl = `${PREVIEW_ORIGIN}/api/v1/games/monkeyisland7/assets/${hash}`;
  }
  return { schemaVersion: 1, gameId: "monkeyisland7", projectNode: structuredClone(gameNode(project.tree)), game };
}
function setPreviewGlobals(fetchImpl) {
  const old = { location: globalThis.location, fetch: globalThis.fetch, Image: globalThis.Image, createImageBitmap: globalThis.createImageBitmap, localStorage: globalThis.localStorage };
  Object.defineProperty(globalThis, "location", { configurable: true, value: {
    origin: PREVIEW_ORIGIN, hostname: new URL(PREVIEW_ORIGIN).hostname,
    search: "?sharedSave=1", href: PREVIEW_ORIGIN + "/monkeyisland7/",
  } });
  globalThis.fetch = fetchImpl;
  globalThis.Image = class {
    naturalWidth = 1; naturalHeight = 1;
    set src(value) { this.currentSrc = value; queueMicrotask(() => this.onload?.()); }
  };
  delete globalThis.createImageBitmap;
  return () => {
    for (const key of ["location", "fetch", "Image", "createImageBitmap", "localStorage"]) {
      if (old[key] === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, { configurable: true, value: old[key] });
    }
  };
}

test("preview loads D1 first and does not request a stale static export when a revision exists", async () => {
  const project = JSON.parse(await readFile(PROJECT_URL, "utf8"));
  const snapshot = snapshotFrom(project);
  const calls = [];
  const legacy = new Map([
    ["adventureStudioLiveActionZonesV1:" + GAME_ID + ":room-passage", "stale"],
    ["adventureStudioLiveWalkAreasV1:" + GAME_ID + ":room-passage", "stale"],
    ["adventureStudioLiveScenesV1:" + GAME_ID, "stale"],
    ["adventureStudioLiveInventarioTreeV1:" + GAME_ID, "stale"],
    ["adventureStudioLiveInventarioV1:" + GAME_ID, "stale"],
    ["adventureStudioLiveDialoguesV1:" + GAME_ID, "stale"],
    ["adventureStudioLiveActionZonesV1:" + GAME_ID + "-neighbor:room-1", "keep"],
    ["adventureStudioLiveActionZonesV1:other-game:room-1", "keep"],
    ["unrelatedUserPreference", "keep"],
  ]);
  const storage = { get length() { return legacy.size; }, key(index) { return [...legacy.keys()][index] ?? null; }, removeItem(key) { legacy.delete(key); } };
  const restore = setPreviewGlobals(async input => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, PREVIEW_ORIGIN);
    calls.push(url.pathname);
    if (url.pathname === "/api/v1/games/monkeyisland7/state") {
      return Response.json({ gameId: "monkeyisland7", revision: 12, state: snapshot });
    }
    if (url.pathname.startsWith("/api/v1/games/monkeyisland7/assets/")) {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/webp" } });
    }
    if (url.pathname.endsWith("monkeyisland7.asproject.json")) {
      throw new Error("static export must not be consulted for an existing D1 revision");
    }
    throw new Error(`unexpected fetch ${url.href}`);
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  try {
    const loaded = await loadAuthoritativeProject();
    assert.equal(loaded.sharedRevision, 12);
    assert.deepEqual([...legacy.keys()].sort(), [
      "adventureStudioLiveActionZonesV1:" + GAME_ID + "-neighbor:room-1",
      "adventureStudioLiveActionZonesV1:other-game:room-1",
      "unrelatedUserPreference",
    ].sort(), "only exact MI7 local overlays are deleted after D1 backgrounds validate");
    assert.equal(loaded.resources.games[GAME_ID].rooms["room-muelle-contrabando"].backgrounds[0].assetRef, snapshot.game.rooms["room-muelle-contrabando"].backgrounds[0].assetRef);
    assert.ok(gameNode(loaded.tree));
    assert.equal(calls[0], "/api/v1/games/monkeyisland7/state", "D1 is queried before static export");
    assert.equal(calls.some(path => path.endsWith("monkeyisland7.asproject.json")), false, "a local/static copy cannot override an existing revision");
  } finally { restore(); }
});

test("empty D1 may read the complete export only as the explicit migration source", async () => {
  const source = await readFile(PROJECT_URL, "utf8");
  const calls = [];
  const restore = setPreviewGlobals(async input => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, PREVIEW_ORIGIN);
    calls.push(url.pathname);
    if (url.pathname === "/api/v1/games/monkeyisland7/state") return Response.json({ gameId: "monkeyisland7", revision: 0, state: null });
    if (url.pathname.endsWith("monkeyisland7.asproject.json")) return new Response(source, { headers: { "content-type": "application/json" } });
    if (url.pathname.startsWith("/monkeyisland7/assets/")) return new Response(new Uint8Array([4, 5, 6]), { headers: { "content-type": "image/webp" } });
    if (url.protocol === "data:") return new Response(new Uint8Array([7, 8, 9]), { headers: { "content-type": "image/webp" } });
    throw new Error(`unexpected fetch ${url.href}`);
  });
  try {
    const loaded = await loadAuthoritativeProject();
    assert.equal(loaded.sharedRevision, 0);
    assert.ok(loaded.resources.games[GAME_ID]);
    assert.equal(calls[0], "/api/v1/games/monkeyisland7/state");
    assert.equal(calls.filter(path => path.endsWith("monkeyisland7.asproject.json")).length, 1);
  } finally { restore(); }
});

test("preview fails closed when D1 cannot be read instead of falling back to local export", async () => {
  const calls = [];
  const restore = setPreviewGlobals(async input => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, PREVIEW_ORIGIN);
    calls.push(url.pathname);
    return new Response("unavailable", { status: 503 });
  });
  try {
    await assert.rejects(loadAuthoritativeProject(), /revisión compartida.*503/);
    assert.deepEqual(calls, ["/api/v1/games/monkeyisland7/state"]);
  } finally { restore(); }
});
