// P3 (pilot, flag delta_refresh): the page side of refreshes that send only what changed. The main page's refresh() asks window.lsp3.next
// for the new state before it falls back to the whole /api/state answer. See worker/modules/p3.js.
import { applyStateDelta, hashText } from "./p3.js";

function p3Client(apply, hash) {
  "use strict";
  const stats = { delta:0, full:0, fallback:0, bytes:0 };
  async function next(prev) {
    if (!prev || !prev.etag) return null;
    const res = await fetch("/api/state?since=" + encodeURIComponent(prev.etag), { headers:{ Accept:"application/json" }, cache:"no-store" });
    if (!res.ok) return null;
    const text = await res.text(); stats.bytes += text.length;
    let d = null; try { d = JSON.parse(text); } catch (_) { return null; }
    if (!d || typeof d !== "object") return null;
    if (d.delta !== true) { stats.full++; return d.viewer ? d : null; }   // the server had no summary for this tag: it sent the whole answer
    const out = apply(prev, d, hash);
    if (!out) { stats.fallback++; return null; }
    out.etag = d.etag; stats.delta++;
    return out;
  }
  window.lsp3 = { next, stats };
}

export const P3_SCRIPT = "(" + p3Client.toString() + ")(" + applyStateDelta.toString() + "," + hashText.toString() + ");";
