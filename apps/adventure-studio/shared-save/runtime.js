import { createIndexedDbDraftStore, createSharedSaveClient } from "./client.js";

const GAME_KEY = "monkeyisland7";
const GAME_NODE_ID = "game-2f777638-936f-4a50-94c3-38369f415d19";

export function createMi7RuntimeSave(project, { fetchImpl = fetch } = {}) {
  const drafts = createIndexedDbDraftStore();
  const client = () => createSharedSaveClient({ apiBase: location.origin, gameId: GAME_KEY, draftStore: drafts, fetchImpl });
  const objectUrl = hash => `${location.origin}/api/v1/games/${GAME_KEY}/assets/${hash}`;

  async function editStatus() {
    const status = await client().editStatus();
    return { ...status, authorized: Boolean(status.available && status.configured && status.authorized) };
  }

  async function canEdit() { return (await editStatus()).authorized; }
  async function authorize() { return canEdit(); }
  async function unlock(candidate) {
    if (typeof candidate !== "string" || !candidate) return { authorized: false, reason: "empty_password" };
    return client().checkEditPassword(candidate);
  }
  async function lock() { return client().clearEditSession(); }

  function projectNode() {
    const visit = nodes => {
      for (const node of nodes || []) {
        if (node?.id === GAME_NODE_ID) return node;
        const child = visit(node?.children);
        if (child) return child;
      }
      return null;
    };
    return visit(project.tree);
  }

  async function externalizeGameAssets(game) {
    const embedded = new Map((project.assets || []).map(asset => [asset.assetKey, asset.dataUrl]));
    const uploadedBySource = new Map();
    const isMi7StaticAsset = source => {
      try {
        const url = new URL(source, location.href);
        return url.origin === location.origin && url.pathname.startsWith("/monkeyisland7/assets/");
      } catch { return false; }
    };
    async function upload(source, mime, cacheKey) {
      if (cacheKey && uploadedBySource.has(cacheKey)) return uploadedBySource.get(cacheKey);
      const response = await fetchImpl(new URL(source, location.href).href, { cache: "no-store" });
      if (!response.ok) throw new Error(`No se pudo leer un asset de MI7 (${response.status}).`);
      const blob = await response.blob();
      const reference = await client().uploadAsset(new Uint8Array(await blob.arrayBuffer()), mime || blob.type || "application/octet-stream");
      if (cacheKey) uploadedBySource.set(cacheKey, reference);
      return reference;
    }
    async function visit(value) {
      if (Array.isArray(value)) { for (const child of value) await visit(child); return; }
      if (!value || typeof value !== "object") return;
      if (typeof value.assetRef === "string" && /^sha256:[a-f0-9]{64}$/.test(value.assetRef)) {
        const url = objectUrl(value.assetRef.slice(7));
        if (value.assetKey !== undefined) value.assetKey = value.assetRef;
        if (value.sourceUrl !== undefined) value.sourceUrl = url;
        if (value.url !== undefined) value.url = url;
        if (value.assetUrl !== undefined) value.assetUrl = url;
      } else if (typeof value.assetKey === "string") {
        const source = embedded.get(value.assetKey) || value.sourceUrl || value.url || value.assetUrl;
        if (typeof source === "string" && source) {
          const mime = typeof value.type === "string" && value.type.includes("/") ? value.type : undefined;
          const reference = await upload(source, mime, value.assetKey);
          value.assetRef = reference;
          value.assetKey = reference;
          const url = objectUrl(reference.slice(7));
          value.sourceUrl = url;
          if ("url" in value) value.url = url;
          if ("assetUrl" in value) value.assetUrl = url;
          delete value.sourceEncoding;
        }
      } else {
        const source = [value.url, value.assetUrl, value.sourceUrl].find(candidate => typeof candidate === "string" && isMi7StaticAsset(candidate));
        if (source) {
          const reference = await upload(source, undefined, source);
          value.assetRef = reference;
          value.assetKey = reference;
          const url = objectUrl(reference.slice(7));
          value.sourceUrl = url;
          value.url = url;
          if ("assetUrl" in value) value.assetUrl = url;
        }
      }
      for (const child of Object.values(value)) await visit(child);
    }
    await visit(game);
  }

  async function save() {
    if (!await authorize()) return { saved: false, authorized: false };
    const node = projectNode();
    const game = project.resources?.games?.[GAME_NODE_ID];
    if (!node || !game) throw new Error("No se encontró Monkey Island 7 en el proyecto cargado.");
    const localState = { schemaVersion: 1, gameId: GAME_KEY, projectNode: structuredClone(node), game: structuredClone(game) };
    try {
      const state = structuredClone(localState);
      await externalizeGameAssets(state.game);
      let result;
      if (project.sharedRevision === 0) {
        if (!window.confirm("La nube está vacía. Migrar ahora el export vigente de Monkey Island 7?")) return { saved: false, authorized: true, cancelled: true };
        result = await client().migrate(state);
        if (!result.migrated) return { saved: false, conflict: true, currentRevision: result.cloud?.revision };
      } else {
        result = await client().save(state, project.sharedRevision);
        if (!result.saved) return result;
      }
      project.sharedRevision = result.revision;
      return { saved: true, revision: result.revision };
    } catch (error) {
      if (error instanceof TypeError) {
        await drafts.put(GAME_KEY, { state: localState, baseRevision: project.sharedRevision, status: "pending-assets", updatedAt: Date.now() });
        return { saved: false, pending: true };
      }
      throw error;
    }
  }

  return { editStatus, canEdit, authorize, unlock, lock, save };
}
