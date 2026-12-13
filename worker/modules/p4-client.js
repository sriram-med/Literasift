// P4 (pilot, flag local_cache): the first screen paints at once from an encrypted copy of the last state this browser received, then the
// page asks for what changed since that copy (P3, /api/state?since=) and replaces it. Nothing waits for the network to show the work.
//
// - The copy is kept in this browser's IndexedDB, one record per person, encrypted with AES-GCM. The key comes from the server
//   (/api/p4/cache-key) for the signed-in person only and is never stored: without a valid session the copy cannot be read.
// - Signing out deletes the copy (and the server's sign-out answer asks the browser to clear the site's storage as well).
// - When the flag is off, any copy is deleted at the next visit. A copy that does not decrypt or does not draw is dropped and the page
//   loads normally.
// - While the copy is shown, a small note says the page is updating; actions are checked by the server as always.
//
// Sent to the browser as source text: it must not use anything from this module's scope. `storeFactory` is the storage (IndexedDB in the
// browser; a test passes its own).
export function p4Client(storeFactory) {
  "use strict";
  const FORMAT = 1, enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const store = storeFactory();
  let keyInfo = null;
  async function info() {
    if (keyInfo) return keyInfo;
    let j = null;
    try { const r = await fetch("/api/p4/cache-key", { headers:{ Accept:"application/json" }, cache:"no-store" }); j = r.ok ? await r.json() : null; } catch (_) { j = null; }
    if (!j || !j.on || !j.key || !j.id) { if (j && j.on === false) await store.clear().catch(() => {}); keyInfo = { on:false }; return keyInfo; }
    keyInfo = { on:true, id:j.id, key:await crypto.subtle.importKey("raw", b64(j.key), "AES-GCM", false, ["encrypt", "decrypt"]) };
    return keyInfo;
  }
  async function cached() {
    const k = await info(); if (!k.on) return null;
    const rec = await store.get(k.id).catch(() => null);
    if (!rec || rec.format !== FORMAT) return null;
    try {
      const plain = await crypto.subtle.decrypt({ name:"AES-GCM", iv:rec.iv }, k.key, rec.data);
      const d = JSON.parse(dec.decode(plain));
      return d && d.viewer && d.config && d.etag ? d : null;
    } catch (_) { await store.del(k.id).catch(() => {}); return null; }
  }
  let timer = 0, pending = null, saving = Promise.resolve();
  async function flush() {
    if (timer) { clearTimeout(timer); timer = 0; }
    const d = pending; pending = null; if (!d || !d.etag) return saving;
    saving = saving.then(async () => {
      const k = await info().catch(() => ({ on:false })); if (!k.on) return;
      const copy = Object.assign({}, d); delete copy.accounts; delete copy.stale;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name:"AES-GCM", iv }, k.key, enc.encode(JSON.stringify(copy)));
      await store.put(k.id, { format:FORMAT, iv, data, at:Date.now() });
    }).catch(() => {});
    return saving;
  }
  // Saved a few seconds after the last change, and when the page is hidden, so a burst of saves writes once.
  function save(d) { pending = d; if (!timer) timer = setTimeout(flush, 4000); }
  async function clear() { pending = null; if (timer) { clearTimeout(timer); timer = 0; } await saving; await store.clear().catch(() => {}); }
  function stale(on) {
    if (typeof document === "undefined") return;
    let n = document.getElementById("p4stale");
    if (!on) { if (n) n.remove(); return; }
    if (!n) { n = document.createElement("div"); n.id = "p4stale"; n.className = "p4-stale"; n.setAttribute("role", "status"); n.textContent = "Showing your last copy while the latest data loads…"; document.body.appendChild(n); }
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
    // Sign-out: delete the copy first, then let the form go.
    document.addEventListener("submit", ev => {
      const f = ev.target; if (!f || !f.getAttribute || f.getAttribute("action") !== "/logout" || f.dataset.p4done) return;
      ev.preventDefault(); ev.stopImmediatePropagation(); f.dataset.p4done = "1";
      Promise.race([clear(), new Promise(r => setTimeout(r, 1500))]).catch(() => {}).then(() => f.submit());
    }, true);
  }
  window.lsp4 = { cached, save, flush, clear, stale };
}

// IndexedDB storage: one database, one object store, records keyed by the person's cache id.
export function idbStore() {
  "use strict";
  const NAME = "literasift-cache", OS = "state";
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((ok, no) => {
    if (typeof indexedDB === "undefined") { no(new Error("no IndexedDB")); return; }
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(OS)) r.result.createObjectStore(OS); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const run = (mode, fn) => db().then(d => new Promise((ok, no) => { const tx = d.transaction(OS, mode), req = fn(tx.objectStore(OS)); tx.oncomplete = () => ok(req && req.result); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error); }));
  return {
    get:id => run("readonly", s => s.get(id)),
    put:(id, v) => run("readwrite", s => s.put(v, id)),
    del:id => run("readwrite", s => s.delete(id)),
    clear:() => run("readwrite", s => s.clear()),
  };
}

export const P4_SCRIPT = "(" + p4Client.toString() + ")(" + idbStore.toString() + ");";
export const P4_CSS = ".p4-stale{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:60;background:var(--ls-surface,#fff);color:var(--ls-fg-muted,#555);border:1px solid var(--ls-border,#ccd);border-radius:999px;padding:6px 14px;font-size:13px;box-shadow:0 2px 8px rgba(0,0,0,.08)}";
