// Tests run offline. Without this, a test that names a synthetic PMID such as "1" reaches the real PubMed on a machine with internet access
// (for example GitHub's runners), gets a real 1970s article back and fails, while it passes on a machine without access.
// Only loopback addresses are allowed; a test that wants a network answer installs its own fetch with withFetch (test/helpers.mjs).
// Set LITERASIFT_TEST_NETWORK=1 to let tests reach the internet on purpose.
if (process.env.LITERASIFT_TEST_NETWORK !== "1") {
  const real = globalThis.fetch, LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
  globalThis.fetch = function offlineFetch(input, init) {
    const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
    if (LOCAL.has(url.hostname)) return real(input, init);
    const err = new TypeError("fetch failed");
    err.cause = Object.assign(new Error("Tests run offline: " + url.hostname + " is not reachable (set LITERASIFT_TEST_NETWORK=1 to allow)"), { code:"ENOTFOUND" });
    return Promise.reject(err);
  };
}
