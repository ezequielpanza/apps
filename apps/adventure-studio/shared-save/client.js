export const sharedSaveEnabled = (locationLike = globalThis.location) => {
  if (!locationLike || new URLSearchParams(locationLike.search).get("sharedSave") !== "1") return false;
  const hostname = String(locationLike.hostname || "").toLowerCase();
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ||
    /^adventure-studio-shared-save-preview\.[a-z0-9-]+\.workers\.dev$/.test(hostname);
};

export function createSharedSaveClient({ apiBase, gameId = "monkeyisland7", draftStore, fetchImpl = fetch }) {
  const stateUrl = `${apiBase.replace(/\/$/, "")}/api/v1/games/${encodeURIComponent(gameId)}/state`;
  const sameOrigin = { credentials: "same-origin" };
  return {
    async editStatus() {
      const response = await fetchImpl(`${apiBase.replace(/\/$/, "")}/api/v1/games/${encodeURIComponent(gameId)}/edit-access`, sameOrigin);
      if (response.status === 404) return { configured: false, available: false };
      if (!response.ok) throw new Error(`edit_status_failed_${response.status}`);
      return { ...(await response.json()), available: true };
    },
    async checkEditPassword(password) {
      const response = await fetchImpl(`${apiBase.replace(/\/$/, "")}/api/v1/games/${encodeURIComponent(gameId)}/edit-access`, {
        ...sameOrigin, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }),
      });
      if (response.status === 401) return { authorized: false, reason: "incorrect_password" };
      if (response.status === 503) return { authorized: false, reason: "password_not_configured" };
      if (!response.ok) throw new Error(`edit_check_failed_${response.status}`);
      return { authorized: true };
    },
    async clearEditSession() {
      const response = await fetchImpl(`${apiBase.replace(/\/$/, "")}/api/v1/games/${encodeURIComponent(gameId)}/edit-access`, { ...sameOrigin, method: "DELETE" });
      if (!response.ok) throw new Error(`edit_session_clear_failed_${response.status}`);
      return response.json();
    },
    async read() {
      const response = await fetchImpl(stateUrl, sameOrigin);
      if (!response.ok) throw new Error(`read_failed_${response.status}`);
      return response.json();
    },
    async migrate(localState) {
      const current = await this.read();
      if (current.revision !== 0) return { migrated: false, reason: "cloud_not_empty", cloud: current };
      const response = await fetchImpl(stateUrl, { ...sameOrigin, method: "PUT", headers: { "content-type": "application/json", "if-match": '"0"' }, body: JSON.stringify(localState) });
      if (response.status === 409) return { migrated: false, reason: "conflict", cloud: await response.json() };
      if (!response.ok) throw new Error(`migration_failed_${response.status}`);
      const saved = await response.json();
      await draftStore?.clear(gameId);
      return { migrated: true, ...saved };
    },
    async save(state, baseRevision) {
      const serialized = JSON.stringify(state);
      await draftStore?.put(gameId, { state, baseRevision, status: "pending", updatedAt: Date.now() });
      try {
        const response = await fetchImpl(stateUrl, { ...sameOrigin, method: "PUT", headers: { "content-type": "application/json", "if-match": `"${baseRevision}"` }, body: serialized });
        if (response.status === 409) return { saved: false, conflict: true, ...(await response.json()) };
        if (!response.ok) throw new Error(`save_failed_${response.status}`);
        const result = await response.json();
        await draftStore?.clear(gameId);
        return { saved: true, ...result };
      } catch (error) {
        if (error instanceof TypeError) return { saved: false, pending: true, error: "offline" };
        throw error;
      }
    },
    async resume() {
      const draft = await draftStore?.get(gameId);
      if (!draft) return { resumed: false, reason: "no_pending_draft" };
      try {
        const result = await this.save(draft.state, draft.baseRevision);
        return result.saved ? { resumed: true, ...result } : { resumed: false, ...result };
      } catch (error) {
        if (error instanceof TypeError) return { resumed: false, pending: true, error: "offline" };
        throw error;
      }
    },
    async uploadAsset(bytes, contentType) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((n) => n.toString(16).padStart(2, "0")).join("");
      const response = await fetchImpl(`${apiBase.replace(/\/$/, "")}/api/v1/games/${encodeURIComponent(gameId)}/assets/${hash}`, { ...sameOrigin, method: "PUT", headers: { "content-type": contentType }, body: data });
      if (!response.ok) throw new Error(`asset_upload_failed_${response.status}`);
      return (await response.json()).asset;
    },
  };
}

export function createIndexedDbDraftStore(indexedDBImpl = indexedDB) {
  const open = () => new Promise((resolve, reject) => {
    const request = indexedDBImpl.open("adventure-studio-shared-save", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function transact(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("drafts", mode), store = tx.objectStore("drafts");
      const request = fn(store);
      let result;
      if (request) { request.onsuccess = () => { result = request.result; }; request.onerror = () => reject(request.error); }
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("draft_transaction_aborted")); };
    });
  }
  return {
    put: (gameId, value) => transact("readwrite", (store) => store.put(value, gameId)),
    get: (gameId) => transact("readonly", (store) => store.get(gameId)),
    clear: (gameId) => transact("readwrite", (store) => store.delete(gameId)),
  };
}
