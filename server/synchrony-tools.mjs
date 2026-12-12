import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("./synchrony_tools.py", import.meta.url));

export function synchronyTools(env, reportPdfFailure) {
  const tools = {};
  if (env.SYNCHRONY_NODE_DIR) {
    try {
      const mammoth = createRequire(env.SYNCHRONY_NODE_DIR + "/package.json")("mammoth");
      tools.DOCX_TEXT_FN = async bytes => {
        const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) }, { externalFileAccess: false });
        return result.value.trim().slice(0, 2_000_000);
      };
    } catch {
      console.warn("Synchrony DOCX intake is unavailable. Check SYNCHRONY_NODE_DIR.");
    }
  }
  if (env.DOCLING_PYTHON) {
    let extracting = false;
    tools.DOCLING_TEXT_FN = async bytes => {
      if (extracting) return "";
      extracting = true;
      try {
        return await run(env.DOCLING_PYTHON, "pdf", bytes, 120_000, reportPdfFailure);
      } finally {
        extracting = false;
      }
    };
  }
  if (env.RAPIDFUZZ_PYTHON) tools.CITATION_MATCH_FN = async (title, candidates) =>
    JSON.parse(await run(env.RAPIDFUZZ_PYTHON, "match", JSON.stringify({ title, candidates }), 5_000));
  return tools;
}

function run(python, operation, input, timeout, reportFailure) {
  return new Promise((resolve, reject) => {
    const child = execFile(python, [bridge, operation], {
      encoding: "utf8", timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) {
        reportFailure?.(stderr.slice(-4000));
        reject(new Error("Synchrony " + operation + " adapter failed."));
      }
      else resolve(stdout);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
