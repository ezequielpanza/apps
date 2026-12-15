import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { indexedDB as testIndexedDB } from "fake-indexeddb";
import { createMi7RuntimeSave } from "../runtime.js";

const GAME_ID = "game-2f777638-936f-4a50-94c3-38369f415d19";
const PROJECT_URL = new URL("../../monkeyisland7/monkeyisland7.asproject.json", import.meta.url);
const ASSET_ROOT = new URL("../../monkeyisland7/assets/", import.meta.url);

async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map(value => value.toString(16).padStart(2, "0")).join("");
}

test("explicit MI7 migration uploads every referenced background, portrait, and animation to D1", async () => {
  const project = JSON.parse(await readFile(PROJECT_URL, "utf8"));
  const game = project.resources.games[GAME_ID];
  assert.ok(game);
  const expected = new Map();
  for (const asset of project.assets || []) {
    const match = /^data:([^;,]+);base64,(.*)$/.exec(asset.dataUrl || "");
    assert.ok(match, `embedded source for ${asset.assetKey}`);
    const bytes = Buffer.from(match[2], "base64");
    const gameMime = Object.values(project.resources.games[GAME_ID].rooms).flatMap(room => room.backgrounds || []).find(item => item.assetKey === asset.assetKey)?.type;
    expected.set(await sha256(bytes), { bytes, mime: gameMime || match[1] });
  }
  for (const path of [
    "rooms/muelle-del-contrabando.webp",
    "rooms/aduana-de-la-marea.webp",
    "concept-art/guybrush-threepwood.webp",
    "animations/stand.gif",
    "animations/walk.gif",
    "animations/talk.gif",
  ]) {
    const bytes = new Uint8Array(await readFile(new URL(path, ASSET_ROOT)));
    const mime = path.endsWith(".gif") ? "image/gif" : "image/webp";
    expected.set(await sha256(bytes), { bytes, mime });
  }

  const uploaded = new Map();
  let savedSnapshot;
  const locationBefore = globalThis.location;
  const indexedDBBefore = globalThis.indexedDB;
  const windowBefore = globalThis.window;
  Object.defineProperty(globalThis, "location", { configurable: true, value: {
    origin: "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev",
    hostname: "adventure-studio-shared-save-preview.ezequielpanza.workers.dev",
    search: "?sharedSave=1",
    href: "https://adventure-studio-shared-save-preview.ezequielpanza.workers.dev/monkeyisland7/",
  } });
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: testIndexedDB });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { confirm: () => true } });
  const nativeFetch = globalThis.fetch;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input, location.href);
    if (url.protocol === "data:") return nativeFetch(input, init);
    if (url.pathname.endsWith("/edit-access") && init.method !== "POST") {
      return Response.json({ configured: true, authorized: true });
    }
    if (url.pathname.endsWith("/state") && !init.method) {
      return Response.json({ gameId: "monkeyisland7", revision: 0, state: null });
    }
    if (url.pathname.includes("/assets/") && init.method === "PUT") {
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      const mime = new Headers(init.headers).get("content-type");
      const hash = await sha256(bytes);
      uploaded.set(hash, { bytes, mime });
      return Response.json({ asset: `sha256:${hash}` });
    }
    if (url.pathname.endsWith("/state") && init.method === "PUT") {
      savedSnapshot = JSON.parse(await new Response(init.body).text());
      return Response.json({ gameId: "monkeyisland7", revision: 1, sha256: "test" });
    }
    const sourcePath = url.pathname.replace(/^\/monkeyisland7\/assets\//, "");
    try {
      const bytes = new Uint8Array(await readFile(new URL(sourcePath, ASSET_ROOT)));
      return new Response(bytes, { headers: { "content-type": sourcePath.endsWith(".gif") ? "image/gif" : "image/webp" } });
    } catch {
      return new Response("missing fixture", { status: 404 });
    }
  };

  try {
    const saver = createMi7RuntimeSave(project, { fetchImpl });
    assert.deepEqual(await saver.save(), { saved: true, revision: 1 });
    assert.deepEqual([...uploaded.keys()].sort(), [...expected.keys()].sort(), "all eight unique game assets were uploaded");
    for (const [hash, source] of expected) {
      const stored = uploaded.get(hash);
      assert.ok(stored, `stored asset ${hash}`);
      assert.equal(stored.mime, source.mime);
      assert.equal(stored.bytes.byteLength, source.bytes.byteLength);
      assert.equal(await sha256(stored.bytes), hash);
    }
    assert.ok(savedSnapshot);
    const serialized = JSON.stringify(savedSnapshot);
    assert.equal(serialized.includes("data:image/"), false, "snapshot contains no inline base64");
    const staticPaths = [];
    const inspectStaticPaths = value => {
      if (Array.isArray(value)) for (const child of value) inspectStaticPaths(child);
      else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
        if (["url", "assetUrl", "sourceUrl"].includes(key) && typeof child === "string" && child.startsWith("/monkeyisland7/assets/")) staticPaths.push(child);
        inspectStaticPaths(child);
      }
    };
    inspectStaticPaths(savedSnapshot.game);
    assert.deepEqual(staticPaths, [], "snapshot does not fall back to static game asset URLs");
    const refs = new Set();
    const walk = value => {
      if (Array.isArray(value)) for (const child of value) walk(child);
      else if (value && typeof value === "object") {
        if (typeof value.assetRef === "string") refs.add(value.assetRef);
        for (const child of Object.values(value)) walk(child);
      }
    };
    walk(savedSnapshot.game);
    assert.deepEqual([...refs].sort(), [...expected.keys()].map(hash => `sha256:${hash}`).sort());
  } finally {
    if (locationBefore === undefined) delete globalThis.location; else Object.defineProperty(globalThis, "location", { configurable: true, value: locationBefore });
    if (indexedDBBefore === undefined) delete globalThis.indexedDB; else Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: indexedDBBefore });
    if (windowBefore === undefined) delete globalThis.window; else Object.defineProperty(globalThis, "window", { configurable: true, value: windowBefore });
  }
});
