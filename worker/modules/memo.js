// LiteraSift 3.0 Stable: small, bounded caches for pure functions that the page load repeats for every article.
// A result is reused only when the inputs are the same text: the key carries a 64-bit fingerprint of the whole input, so an edited article is recomputed.

// Two independent 32-bit FNV-1a passes over the string (different offsets), joined: a 64-bit fingerprint.
export function fingerprint(text) {
  const s = String(text);
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15);
  }
  return (h1 >>> 0).toString(36) + "." + (h2 >>> 0).toString(36);
}

// A map that forgets everything once it holds `limit` entries, so memory stays bounded.
export function boundedMemo(limit = 50000) {
  const map = new Map();
  return {
    get size() { return map.size; },
    get(key) { return map.get(key); },
    has(key) { return map.has(key); },
    set(key, value) { if (map.size >= limit) map.clear(); map.set(key, value); return value; },
    clear() { map.clear(); },
  };
}

// compute(article, molecules) for a pure function of the article and its molecules, remembered by content.
export function memoByArticle(memo, tag, article, molecules, compute) {
  const key = tag + "|" + (molecules || []).join("\u0001") + "|" + fingerprint(JSON.stringify(article ?? null));
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  return memo.set(key, compute(article, molecules));
}
