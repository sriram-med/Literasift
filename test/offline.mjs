// Loaded before every test file (see "test" in package.json). Tests use synthetic data only, so they must never reach a real service:
// any outbound request fails at once, the same way it does when the network is down. A test that needs a service stubs fetch itself (helpers.mjs withFetch).
// Without this, a test machine with internet access (such as CI) fetched real PubMed records for synthetic PMIDs and the results depended on the network.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1" || url.hostname === "[::1]") return real(input, init);
  throw new TypeError("fetch failed: network disabled in tests (" + url.hostname + ")");
};
