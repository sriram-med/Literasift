// 3.0 script policy: each page names the exact scripts it may run (by SHA-256 hash), so an injected <script> or onclick="..." does not run.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { cspFor, inlineScripts, scriptHash } from "../server/csp.mjs";

const directive = (csp, name) => (csp.split(/;\s*/).find(d => d.split(/\s+/)[0] === name) || "").split(/\s+/).slice(1);
const hashOf = text => "'sha256-" + createHash("sha256").update(text, "utf8").digest("base64") + "'";

test("cspFor lists one hash per inline script and allows nothing else", () => {
  const page = `<!doctype html><script>a()</script><p>x</p><script type="module">b()</script><script src="/x.js"></script><script>a()</script>`;
  const csp = cspFor(page, { relaxed: false });
  assert.deepEqual(directive(csp, "script-src").sort(), [hashOf("a()"), hashOf("b()")].sort());
  assert.deepEqual(directive(csp, "script-src-attr"), ["'none'"]);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(directive(csp, "script-src").join(" ")));
  for (const d of ["object-src", "base-uri", "frame-ancestors"]) assert.deepEqual(directive(csp, d), ["'none'"], d);
  assert.deepEqual(directive(cspFor("<p>no script</p>", { relaxed: false }), "script-src"), ["'none'"]);
  // The browser reads CR LF and a lone CR as LF before hashing, so the hash is taken the same way.
  assert.deepEqual(inlineScripts("<script>x\r\ny\rz</script>"), ["x\ny\nz"]);
  assert.equal(scriptHash("x\ny"), hashOf("x\ny"));
});

test("the rollback switch puts back the previous policy", () => {
  const csp = cspFor("<script>a()</script>", { relaxed: true });
  assert.deepEqual(directive(csp, "script-src"), ["'unsafe-inline'"]);
  assert.equal(directive(csp, "script-src-attr").length, 0);
});

const freePort = () => new Promise(ok => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("the running server sends each page a policy that matches its own scripts", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ls-csp-")), port = await freePort();
  const secret = randomBytes(24).toString("hex"), runToken = randomBytes(24).toString("hex"), email = "boss@example.org";
  await writeFile(join(dir, "users.json"), JSON.stringify({ [email]: { hash: "unused", v: 0 } }));
  const body = Buffer.from(JSON.stringify({ e: email, v: 0, x: Date.now() + 3600000 })).toString("base64url");
  const cookie = "ls=" + body + "." + createHmac("sha256", secret).update(body).digest("base64url");
  const child = spawn(process.execPath, ["server/index.mjs"], { env: { PATH: process.env.PATH, DATA_DIR: dir, PORT: String(port), SESSION_SECRET: secret, RUN_TOKEN: runToken, COOKIE_SECURE: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(async () => { child.kill(); await rm(dir, { recursive: true, force: true }); });
  let log = ""; child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  for (let i = 0; i < 100 && !log.includes("listening"); i++) await new Promise(r => setTimeout(r, 100));
  assert.ok(log.includes("listening"), log);
  const get = (path, headers = {}) => fetch("http://127.0.0.1:" + port + path, { headers, redirect: "manual" });
  const strict = async (res, scripts) => {
    const csp = res.headers.get("content-security-policy"), html = await res.text(), found = inlineScripts(html);
    assert.equal(found.length, scripts, "inline scripts on the page");
    assert.deepEqual(directive(csp, "script-src").sort(), [...new Set(found.map(hashOf))].sort());
    assert.deepEqual(directive(csp, "script-src-attr"), ["'none'"]);
    assert.ok(!/unsafe-inline/.test(directive(csp, "script-src").join(" ")), csp);
    assert.equal(res.headers.get("content-security-policy").split(",").length, 1, "one policy only");
    return html;
  };

  await strict(await get("/login"), 1);                                   // sign-in page with its landing animation
  const app = await strict(await get("/", { cookie }), 5);                // the app: main script, workbench, operations, P1 and P2 pilots
  assert.ok(app.includes('action="/logout"'), "the sign-out buttons are still added");
  // The sign-out buttons are added outside the scripts, so the scripts the browser runs are the app's own, byte for byte.
  const worker = (await import("../worker/index.js")).default, { makeEnv } = await import("./helpers.mjs");
  const direct = await (await worker.fetch(new Request("https://x/"), (await makeEnv({})).env)).text();
  assert.deepEqual(inlineScripts(app), inlineScripts(direct));
  const gz = await get("/", { cookie, "accept-encoding": "gzip" });     // compressed page carries the same policy
  assert.equal(gz.headers.get("content-security-policy"), (await get("/", { cookie })).headers.get("content-security-policy"));
  await gz.arrayBuffer();

  const health = await get("/healthz");                                 // non-page responses run no script at all
  assert.deepEqual(directive(health.headers.get("content-security-policy"), "script-src"), ["'none'"]);
  await health.arrayBuffer();
  const api = await get("/api/state", { cookie });
  assert.deepEqual(directive(api.headers.get("content-security-policy"), "script-src"), ["'none'"]);
  await api.arrayBuffer();
  const portal = await get("/portal/" + "A".repeat(43));                // portal pages keep their own stricter policy
  assert.match(portal.headers.get("content-security-policy"), /default-src 'none'|script-src 'none'/);
  await portal.arrayBuffer();
});
