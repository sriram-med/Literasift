import MiniSearch from "./vendor/minisearch/index.mjs";

export function rankEvidence(units, fields) {
  const index = new MiniSearch({ fields: ["text"] });
  index.addAll(units);
  const scores = new Map();
  for (const field of fields) {
    for (const hit of index.search(field.label || "")) {
      scores.set(hit.id, Math.max(scores.get(hit.id) || 0, hit.score));
    }
  }
  return [...units].sort((a, b) => (scores.get(b.id) || 0) - (scores.get(a.id) || 0));
}
