import { rm, writeFile } from "node:fs/promises";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";

export const WORKER_HEARTBEAT_FILE_ENV = "KUMIKO_WORKER_HEARTBEAT_FILE";
export const DEFAULT_WORKER_HEARTBEAT_FILE = "/tmp/kumiko-worker-heartbeat";
export const DEFAULT_WORKER_HEARTBEAT_INTERVAL_MS = 10_000;

type ShutdownRegistry = {
  registerShutdownHook(name: string, fn: () => Promise<void>): void;
};

/** A file from a killed previous run would let the probe report a still-booting worker as ready. */
export async function removeStaleWorkerHeartbeat(file: string): Promise<void> {
  try {
    await rm(file, { force: true });
  } catch (e) {
    createFallbackLogger("worker-heartbeat").warn(
      "stale worker heartbeat file could not be removed",
      {
        file,
        error: e instanceof Error ? e.message : String(e),
      },
    );
  }
}

/** Touches a file on an interval so an exec readiness probe can tell a worker that finished
 *  booting and still runs; the worker has no HTTP port a probe could hit. Called only after the
 *  boot succeeded, so a half-booted worker never leaves the file behind. */
export async function startWorkerHeartbeat(opts: {
  readonly file: string;
  readonly intervalMs: number;
  readonly lifecycle: ShutdownRegistry;
}): Promise<void> {
  const log = createFallbackLogger("worker-heartbeat");
  let warned = false;
  const beat = async (): Promise<void> => {
    try {
      await writeFile(opts.file, `${Date.now()}\n`);
    } catch (e) {
      // One warning is enough; a read-only filesystem must not flood the log or crash the worker.
      if (warned) return;
      warned = true;
      log.warn("worker heartbeat file is not writable", {
        file: opts.file,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  await beat();
  const timer = setInterval(() => void beat(), opts.intervalMs);
  // The worker's own work keeps the process alive; the timer alone must not.
  timer.unref();

  opts.lifecycle.registerShutdownHook("workerHeartbeat", async () => {
    clearInterval(timer);
    await rm(opts.file, { force: true });
  });
}
