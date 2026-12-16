import { createIndexedDbDraftStore, createSharedSaveClient } from "./client.js";

const GAME_KEY = "monkeyisland7";
const GAME_NODE_ID = "game-2f777638-936f-4a50-94c3-38369f415d19";

function requestPassword() {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    const form = document.createElement("form");
    const label = document.createElement("label");
    label.textContent = "Contraseña de edición de Monkey Island 7";
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "current-password";
    input.required = true;
    label.append(input);
    const accept = document.createElement("button");
    accept.type = "submit";
    accept.textContent = "Desbloquear";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancelar";
    form.append(label, accept, cancel);
    dialog.append(form);
    document.body.append(dialog);
    let value = null;
    form.addEventListener("submit", event => {
      event.preventDefault();
      value = input.value;
      dialog.close();
    });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      input.value = "";
      dialog.remove();
      resolve(value);
    }, { once: true });
    dialog.showModal();
    input.focus();
  });
}

export function createMi7RuntimeSave(project, { fetchImpl = fetch, drafts = createIndexedDbDraftStore(), origin = location.origin } = {}) {
  const client = createSharedSaveClient({ apiBase: origin, gameId: GAME_KEY, draftStore: drafts, fetchImpl });
  const objectUrl = hash => `${origin}/api/v1/games/${GAME_KEY}/assets/${hash}`;
  let queue = Promise.resolve();
  function findNode(nodes) {
    for (const node of nodes || []) {
      if (node.id === GAME_NODE_ID) return node;
      const child = findNode(node.children);
      if (child) return child;
    }
    return null;
  }
  function snapshot() {
    const node = findNode(project.tree), game = project.resources?.games?.[GAME_NODE_ID];
    if (!node || !game) throw new Error("No se encontró Monkey Island 7.");
    return { schemaVersion: 1, gameId: GAME_KEY, projectNode: structuredClone(node), game: structuredClone(game) };
  }
  async function externalize(state) {
    const embedded = new Map((project.assets || []).map(asset => [asset.assetKey, asset.dataUrl]));
    const uploaded = new Map();
    async function upload(source, mime) {
      if (uploaded.has(source)) return uploaded.get(source);
      const response = await fetchImpl(new URL(source, origin).href, { cache: "no-store" });
      if (!response.ok) throw new Error(`No se pudo leer el recurso (${response.status}).`);
      const blob = await response.blob();
      const contentType = /^(image|audio)\//.test(mime || "") ? mime : blob.type;
      const ref = await client.uploadAsset(new Uint8Array(await blob.arrayBuffer()), contentType);
      uploaded.set(source, ref);
      return ref;
    }
    async function visit(value) {
      if (Array.isArray(value)) { for (const child of value) await visit(child); return; }
      if (!value || typeof value !== "object") return;
      const existing = typeof value.assetRef === "string" && /^sha256:[a-f0-9]{64}$/.test(value.assetRef) ? value.assetRef : null;
      const key = typeof value.assetKey === "string" ? value.assetKey : null;
      const source = embedded.get(key) || value.sourceUrl || value.dataUrl || value.url || value.assetUrl;
      if (existing || (key && /^sha256:[a-f0-9]{64}$/.test(key))) {
        const ref = existing || key;
        value.assetRef = ref;
        if (key) value.assetKey = ref;
        for (const field of ["sourceUrl", "url", "assetUrl"]) if (field in value) value[field] = objectUrl(ref.slice(7));
        delete value.dataUrl;
        delete value.sourceEncoding;
      } else if (typeof source === "string" && (key || source.startsWith("data:") || value.dataUrl || (value.url && /\.(gif|png|jpe?g|webp|mp3|wav|ogg)(\?|$)/i.test(value.url)))) {
        const ref = await upload(source, value.type);
        value.assetRef = ref;
        value.assetKey = ref;
        value.sourceUrl = objectUrl(ref.slice(7));
        for (const field of ["url", "assetUrl"]) if (field in value) value[field] = value.sourceUrl;
        delete value.dataUrl;
        delete value.sourceEncoding;
      }
      for (const child of Object.values(value)) await visit(child);
    }
    await visit(state.game);
    return state;
  }
  async function performSave(local, { migrate = false, baseRevision = project.sharedRevision ?? 0 } = {}) {
    await drafts.put(GAME_KEY, { state: local, baseRevision, status: "pending", updatedAt: Date.now() });
    try {
      const status = await client.editStatus();
      if (!status.authorized) return { saved: false, authorized: false, pending: true };
      if (baseRevision === 0 && !migrate) return { saved: false, needsMigration: true, pending: true };
      const state = await externalize(structuredClone(local));
      let result;
      if (baseRevision === 0) {
        result = await client.migrate(state);
        if (!result.migrated) return { saved: false, conflict: true, currentRevision: result.cloud?.revision, pending: true };
      } else {
        result = await client.save(state, baseRevision);
        if (!result.saved) return { ...result, pending: true };
      }
      project.sharedRevision = result.revision;
      await drafts.clear(GAME_KEY);
      return { saved: true, revision: result.revision };
    } catch (error) {
      if (error instanceof TypeError) return { saved: false, pending: true, error: "offline" };
      throw error;
    }
  }
  function enqueue(local, options) {
    const operation = queue.then(() => performSave(local, options));
    queue = operation.catch(() => {});
    return operation;
  }
  return {
    editStatus: () => client.editStatus(),
    canEdit: async () => Boolean((await client.editStatus()).authorized),
    authorize: async () => {
      if (await client.editStatus().then(s => s.authorized)) return true;
      const status = await client.editStatus();
      if (!status.configured) return false;
      const password = await requestPassword();
      return password !== null && Boolean((await client.checkEditPassword(password)).authorized);
    },
    unlock: password => client.checkEditPassword(password),
    lock: () => client.clearEditSession(),
    capture: snapshot,
    saveSnapshot: (state, options) => enqueue(state, options),
    save: options => enqueue(snapshot(), options),
    pending: () => drafts.get(GAME_KEY),
    resume: async () => {
      const draft = await drafts.get(GAME_KEY);
      if (!draft) return { saved: false, noDraft: true };
      return enqueue(draft.state, { baseRevision: draft.baseRevision, migrate: false });
    },
  };
}
