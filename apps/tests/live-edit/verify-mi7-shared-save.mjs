import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const baseUrl = process.env.MI7_BASE_URL;
const password = process.env.MI7_TEST_PASSWORD;
if (!baseUrl || !password) throw new Error("MI7_BASE_URL and MI7_TEST_PASSWORD are required.");
const api = `${baseUrl.replace(/\/$/, "")}/api/v1/games/monkeyisland7`;
const gameId = "game-2f777638-936f-4a50-94c3-38369f415d19";
const project = JSON.parse(await readFile(path.join(root, "apps/adventure-studio/monkeyisland7/monkeyisland7.asproject.json"), "utf8"));
const game = structuredClone(project.resources.games[gameId]);
const projectNode = (() => {
  const visit = nodes => {
    for (const node of nodes || []) {
      if (node.id === gameId) return node;
      const nested = visit(node.children);
      if (nested) return nested;
    }
    return null;
  };
  return structuredClone(visit(project.tree));
})();
assert.ok(projectNode);
assert.equal(Object.keys(game.rooms || {}).length, 4, "seed source contains four scenes");

const call = (url, options = {}) => fetch(url, options);
let testSessionCookie = "";
const sessionHeaders = extra => ({ ...extra, cookie: testSessionCookie });
const uploadedAssets = new Map();
function inlineData(value) {
  return typeof value === "string" && /^data:(image|audio|video)\//i.test(value);
}
async function uploadAsset(dataUrl, assetKey) {
  if (uploadedAssets.has(assetKey)) return uploadedAssets.get(assetKey);
  const comma = dataUrl.indexOf(",");
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1];
  if (comma < 0 || !mime) throw new Error(`Invalid embedded asset ${assetKey}.`);
  const bytes = Buffer.from(dataUrl.slice(comma + 1), "base64");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const response = await call(`${api}/assets/${hash}`, { method: "PUT", headers: sessionHeaders({ "content-type": mime }), body: bytes });
  assert.equal(response.status, 200, `asset upload accepted for ${assetKey}`);
  const ref = `sha256:${hash}`;
  uploadedAssets.set(assetKey, ref);
  return ref;
}
async function externalize(value, embedded) {
  if (Array.isArray(value)) { for (const child of value) await externalize(child, embedded); return; }
  if (!value || typeof value !== "object") return;
  if (typeof value.assetRef === "string" && /^sha256:[a-f0-9]{64}$/.test(value.assetRef)) {
    const url = `${api}/assets/${value.assetRef.slice(7)}`;
    if (value.assetKey !== undefined) value.assetKey = value.assetRef;
    for (const key of ["url", "assetUrl", "sourceUrl"]) if (key in value || key === "sourceUrl") value[key] = url;
  } else if (typeof value.assetKey === "string") {
    const dataUrl = embedded.get(value.assetKey);
    if (dataUrl) {
      const ref = await uploadAsset(dataUrl, value.assetKey);
      value.assetRef = ref;
      value.assetKey = ref;
      value.sourceUrl = `${api}/assets/${ref.slice(7)}`;
      delete value.sourceEncoding;
    }
  }
  for (const child of Object.values(value)) await externalize(child, embedded);
}
async function readState() {
  const response = await call(`${api}/state`);
  assert.equal(response.status, 200, "public read works without a key");
  return response.json();
}

const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  assert.equal((await call(`${api}/state`, { method: "PUT", headers: { "if-match": '"0"' }, body: "{}" })).status, 401, "write without key denied");
  assert.equal((await call(`${api}/edit-access`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "wrong-preview-key" }) })).status, 401, "wrong key denied");
  assert.deepEqual(await (await call(`${api}/edit-access`)).json(), { configured: true, authorized: false }, "clean profile is not already authorized");
  const authorized = await call(`${api}/edit-access`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
  assert.equal(authorized.status, 200, "correct key accepted by server");
  const setCookie = authorized.headers.get("set-cookie");
  assert.match(setCookie || "", /Secure; HttpOnly; SameSite=Strict/);
  testSessionCookie = setCookie.split(";")[0];

  let current = await readState();
  let state;
  if (!current.state) {
    const embedded = new Map((project.assets || []).map(item => [item.assetKey, item.dataUrl]));
    state = { schemaVersion: 1, gameId: "monkeyisland7", projectNode, game };
    await externalize(state.game, embedded);
  } else {
    state = structuredClone(current.state);
  }
  const marker = `preview-${randomUUID()}`;
  state.game.sharedSavePreviewCheck = marker;
  assert.equal(JSON.stringify(state).includes("data:image/"), false, "state contains no inline base64 image data");
  const staleRevision = current.revision;
  const saved = await call(`${api}/state`, { method: "PUT", headers: sessionHeaders({ "content-type": "application/json", "if-match": `"${staleRevision}"` }), body: JSON.stringify(state) });
  if (saved.status === 409) {
    current = await readState();
    state = structuredClone(current.state);
    state.game.sharedSavePreviewCheck = marker;
    const retried = await call(`${api}/state`, { method: "PUT", headers: sessionHeaders({ "content-type": "application/json", "if-match": `"${current.revision}"` }), body: JSON.stringify(state) });
    assert.equal(retried.status, 200);
  } else assert.equal(saved.status, 200);
  const afterSave = await readState();
  assert.equal(afterSave.state.game.sharedSavePreviewCheck, marker);
  assert.equal(Object.keys(afterSave.state.game.rooms).length, 4);

  const staleWrite = await call(`${api}/state`, { method: "PUT", headers: sessionHeaders({ "content-type": "application/json", "if-match": `"${Math.max(0, afterSave.revision - 1)}"` }), body: JSON.stringify({ ...state, stale: true }) });
  assert.equal(staleWrite.status, 409, "obsolete local revision cannot replace the cloud revision");

  const oldContext = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const oldPage = await oldContext.newPage();
  const oldKey = `adventureStudioLiveWalkAreasV1:${gameId}:room-fb4859dd-12b7-47ed-88ed-f97fa3aefeb4`;
  await oldPage.addInitScript(({ key }) => localStorage.setItem(key, JSON.stringify([{ id: "stale-local-copy" }])), { key: oldKey });
  await oldPage.goto(`${baseUrl.replace(/\/$/, "")}/monkeyisland7/`, { waitUntil: "domcontentloaded" });
  const cloudLoaded = await oldPage.evaluate(async () => {
    const module = await import("./cloud-project.js?preview-password-check=1");
    const loaded = await module.loadAuthoritativeProject();
    const gameId = Object.keys(loaded.resources.games)[0];
    return { revision: loaded.sharedRevision, marker: loaded.resources.games[gameId].sharedSavePreviewCheck, scenes: Object.keys(loaded.resources.games[gameId].rooms).length, localCopy: localStorage.getItem(`adventureStudioLiveWalkAreasV1:${gameId}:room-fb4859dd-12b7-47ed-88ed-f97fa3aefeb4`) };
  });
  assert.equal(cloudLoaded.revision, afterSave.revision);
  assert.equal(cloudLoaded.marker, marker);
  assert.equal(cloudLoaded.scenes, 4);
  assert.ok(cloudLoaded.localCopy, "obsolete local data is preserved while the cloud revision wins");

  await oldPage.locator("#options-button").click();
  await oldPage.locator("#mi7-edit-password").fill("wrong-preview-key");
  await oldPage.locator("#mi7-edit-unlock").click();
  await oldPage.getByText("La contraseña no es válida.").waitFor();
  await oldPage.locator("#mi7-edit-password").fill(password);
  await oldPage.locator("#mi7-edit-unlock").click();
  await oldPage.getByText("Live Edit está desbloqueado en este dispositivo.").waitFor();
  await oldPage.locator("#options-back").click();
  await oldPage.locator("#play-button").click();
  await oldPage.locator("#runtimeOverlay:not([hidden])").waitFor();
  await oldPage.locator("#runtimeMenuButton").click();
  const liveToggle = oldPage.locator("#runtimeLiveModeToggle");
  await liveToggle.check({ force: true });
  await oldPage.locator("#runtimeToolbar:not([hidden])").waitFor();
  const gameSaveButton = oldPage.getByRole("button", { name: "Guardar revisión en Cloudflare" });
  await gameSaveButton.click();
  await oldPage.getByText(/Guardado confirmado · r\d+/).waitFor();
  const savedByGame = await readState();
  assert.ok(savedByGame.revision > afterSave.revision, "Live Edit save created a Cloudflare revision");

  const cleanContext = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const cleanPage = await cleanContext.newPage();
  await cleanPage.goto(`${baseUrl.replace(/\/$/, "")}/monkeyisland7/`, { waitUntil: "domcontentloaded" });
  const cleanCloud = await cleanPage.evaluate(async () => {
    const module = await import("./cloud-project.js?clean-session-check=1");
    const loaded = await module.loadAuthoritativeProject();
    const gameId = Object.keys(loaded.resources.games)[0];
    return { revision: loaded.sharedRevision, marker: loaded.resources.games[gameId].sharedSavePreviewCheck, scenes: Object.keys(loaded.resources.games[gameId].rooms).length };
  });
  assert.deepEqual(cleanCloud, { revision: savedByGame.revision, marker, scenes: 4 }, "clean session automatically sees the latest cloud revision");
  await cleanPage.locator("#options-button").click();
  await cleanPage.getByText("Ingresá la contraseña del juego para habilitar Live Edit.").waitFor();
  assert.equal(await cleanPage.locator("#mi7-edit-lock").isVisible(), false, "clean profile has no persistent edit session");
  await cleanContext.close();
  await oldContext.close();
  console.log("Cloudflare preview: public play read, no/wrong key denied, correct key enables Live Edit, saved revision visible in a clean mobile session, stale local copy preserved but not applied.");
} finally {
  await browser.close();
}
