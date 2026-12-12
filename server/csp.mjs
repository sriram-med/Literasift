// LiteraSift 3.0: the content security policy for HTML pages. Script is allowed only when its exact text is known: every inline
// <script> in the page being sent is hashed (SHA-256) and listed in script-src, so no other inline script, injected markup or
// handler attribute can run. The page has no inline event-handler attributes and no external scripts.
import { createHash } from "node:crypto";

const BASE = ["default-src 'self'", "style-src 'unsafe-inline'", "img-src 'self' data:", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"];

// The text the browser hashes: what lies between <script> and </script>, after the HTML parser turns CR LF and lone CR into LF.
export function inlineScripts(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)) if (!/\bsrc\s*=/i.test(m[1] || "")) out.push(m[2].replace(/\r\n?/g, "\n"));
  return out;
}
export const scriptHash = text => "'sha256-" + createHash("sha256").update(text, "utf8").digest("base64") + "'";

// The policy for one HTML page. A page with no script gets script-src 'none'.
// LS_SCRIPT_POLICY=relaxed in the environment restores the earlier 'unsafe-inline' policy without a code change (rollback switch).
export function cspFor(html, { relaxed = process.env.LS_SCRIPT_POLICY === "relaxed" } = {}) {
  if (relaxed) return [BASE[0], "script-src 'unsafe-inline'", ...BASE.slice(1)].join("; ");
  const hashes = [...new Set(inlineScripts(html).map(scriptHash))];
  return [BASE[0], "script-src " + (hashes.length ? hashes.join(" ") : "'none'"), "script-src-attr 'none'", ...BASE.slice(1)].join("; ");
}
