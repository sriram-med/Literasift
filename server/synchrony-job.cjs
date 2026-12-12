const { createRequire } = require("node:module");
const findRuntime = createRequire(process.env.SYNCHRONY_NODE_DIR + "/package.json");
const { Job } = findRuntime("sidequest");

class SynchronyQueueJob extends Job {
  async run() {
    const response = await fetch("http://127.0.0.1:" + process.env.LITERASIFT_QUEUE_PORT + "/", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.RUN_TOKEN },
      signal: AbortSignal.timeout(180_000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Synchrony queue pass failed (" + response.status + ").");
  }
}

module.exports = { SynchronyQueueJob };
