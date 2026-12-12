import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function startSidequest(config, dataDir, prepareExports) {
  const runtime = createRequire(join(config.SYNCHRONY_NODE_DIR, "package.json"));
  const { Sidequest } = runtime("sidequest");
  const { SynchronyQueueJob } = createRequire(import.meta.url)("./synchrony-job.cjs");
  const expected = Buffer.from("Bearer " + config.RUN_TOKEN);
  let active = false;
  const bridge = http.createServer(async (req, res) => {
    const supplied = Buffer.from(req.headers.authorization || "");
    if (req.method !== "POST" || req.url !== "/" || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.writeHead(404).end();
      return;
    }
    if (active) {
      res.writeHead(409).end();
      return;
    }
    active = true;
    try {
      await prepareExports();
      res.writeHead(204).end();
    } catch {
      res.writeHead(503).end();
    } finally {
      active = false;
    }
  }).listen(0, "127.0.0.1");
  await once(bridge, "listening");
  process.env.LITERASIFT_QUEUE_PORT = String(bridge.address().port);
  try {
    await Sidequest.start({
      backend: { driver: "@sidequest/sqlite-backend", config: join(dataDir, "synchrony-jobs.sqlite") },
      queues: [{ name: "synchrony-exports", concurrency: 1 }],
      dashboard: { enabled: false },
    });
    const enqueue = () => Sidequest.build(SynchronyQueueJob).queue("synchrony-exports")
      .maxAttempts(3).unique(true).enqueue();
    await enqueue();
    const timer = setInterval(() => enqueue().catch(() => console.error("Synchrony export enqueue failed.")), 60_000).unref();
    return async () => {
      clearInterval(timer);
      await Sidequest.stop();
      bridge.close();
    };
  } catch (error) {
    bridge.close();
    await Sidequest.stop();
    throw error;
  }
}

export async function startTemporal(config, reviewFollowUps, onStop) {
  const runtime = createRequire(join(config.SYNCHRONY_NODE_DIR, "package.json"));
  const { Worker, NativeConnection } = runtime("@temporalio/worker");
  const { Connection, ScheduleClient, ScheduleAlreadyRunning } = runtime("@temporalio/client");
  const address = config.TEMPORAL_ADDRESS;
  const namespace = config.TEMPORAL_NAMESPACE || "default";
  const taskQueue = "literasift-synchrony-followups";
  const native = await NativeConnection.connect({ address, connectTimeout: "5 seconds" });
  try {
    const worker = await Worker.create({
      connection: native, namespace, taskQueue, activities: { reviewFollowUps },
      workflowsPath: fileURLToPath(new URL("./synchrony-workflow.cjs", import.meta.url)),
      bundlerOptions: {
        webpackConfigHook: webpack => ({
          ...webpack,
          resolve: { ...webpack.resolve, modules: [join(config.SYNCHRONY_NODE_DIR, "node_modules"), ...(webpack.resolve?.modules || [])] },
        }),
      },
      maxConcurrentActivityTaskExecutions: 1,
    });
    const connection = await Connection.connect({ address, connectTimeout: "5 seconds" });
    try {
      const client = new ScheduleClient({ connection, namespace });
      await client.create({
        scheduleId: taskQueue,
        spec: { intervals: [{ every: "1 minute" }] },
        action: { type: "startWorkflow", workflowType: "synchronyFollowUpSweep", taskQueue, workflowExecutionTimeout: "10 minutes" },
        policies: { overlap: "SKIP", catchupWindow: "5 minutes" },
      }).catch(error => {
        if (!(error instanceof ScheduleAlreadyRunning)) throw error;
      });
    } finally {
      await connection.close();
    }
    void worker.run().catch(() => console.error("Synchrony Temporal worker stopped.")).finally(async () => {
      onStop();
      await native.close().catch(() => {});
    });
  } catch (error) {
    await native.close().catch(() => {});
    throw error;
  }
}
