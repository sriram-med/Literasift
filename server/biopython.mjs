import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("./biopython_entrez.py", import.meta.url));

export async function makeBioEntrez(python) {
  if (!python) return undefined;

  function run(args, request, timeout) {
    return new Promise((resolve, reject) => {
      const child = execFile(python, [bridge, ...args], {
        encoding: "utf8", timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
      }, (error, stdout, stderr) => {
        if (!error) { resolve(stdout); return; }
        const http = /^http_(\d{3})$/.exec(stderr.trim());
        // Do not include Python exceptions, URLs, JSON input or process details in app errors.
        reject(new Error(http ? "PubMed returned HTTP " + http[1] : "Bio.Entrez did not return a response."));
      });
      child.stdin.on("error", () => {});
      child.stdin.end(request ? JSON.stringify(request) : "");
    });
  }

  try { await run(["--check"], null, 5000); }
  catch { throw new Error("BIOPYTHON_BIN must point to a Python interpreter with Biopython installed."); }
  return (operation, params, timeout) => run([], { operation, params }, timeout);
}
