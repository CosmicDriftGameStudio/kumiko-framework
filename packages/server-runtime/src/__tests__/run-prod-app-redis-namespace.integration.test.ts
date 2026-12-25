// Shared apps run behind a per-app Redis ACL user that may only touch `~<P>:*` and `&<P>:*`.
// These tests boot runProdApp against that user with KUMIKO_REDIS_PREFIX=<P> and prove boot,
// write, job, cron and SSE fanout run without NOPERM, that nothing lands outside the prefix, and
// that an unprefixed app keeps today's key layout. The shutdown tests cover the SIGTERM-during-job
// contract (finish the job, take no new ones, give up after the drain budget).

import { afterAll, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import type { ProdAppHandle } from "../run-prod-app.ts";
import { bootSuite, call, noteEntity, noteFeature, sseFramesAfter } from "./boot-stage.ts";

const REDIS_URL = process.env["REDIS_URL"] ?? "redis://localhost:16379";
const ACL_PASSWORD = "namespace-test-pw";

type Gate = Record<"started" | "release", PromiseWithResolvers<void>>;
let gate: Gate | undefined;
let heldJobFinished = false;
let extraJobRuns = 0;

const nsProbeFeature = defineFeature("nsprobe", (r) => {
  // Sequential: takes the Redis lock held by the runner's lockRedis.
  r.job({
    name: "held",
    trigger: { manual: true },
    retries: 0,
    concurrency: "sequential",
    handler: async () => {
      gate?.started.resolve();
      await gate?.release.promise;
      heldJobFinished = true;
    },
  });
  r.job({
    name: "extra",
    trigger: { manual: true },
    retries: 0,
    handler: async () => {
      extraJobRuns += 1;
    },
  });
  r.job({
    name: "scheduled",
    trigger: { cron: "0 0 1 1 *" },
    runIn: "worker",
    handler: async () => {},
  });
});

const suite = bootSuite({ entities: [noteEntity] });
const admin = new Redis(REDIS_URL, { lazyConnect: true });
const createdAclUsers: string[] = [];
const touchedKeyPatterns: string[] = [];
const openedQueues: Queue[] = [];

afterAll(async () => {
  for (const queue of openedQueues) await queue.close();
  for (const user of createdAclUsers) await admin.call("ACL", "DELUSER", user);
  for (const pattern of touchedKeyPatterns) {
    const keys = await admin.keys(pattern);
    if (keys.length > 0) await admin.del(...keys);
  }
  admin.disconnect();
});

// The exact rule set documented in docs/reference/infra-requirements.md.
const aclRules = (prefix: string): string[] => [
  "on",
  `>${ACL_PASSWORD}`,
  "resetkeys",
  "resetchannels",
  `~${prefix}:*`,
  `&${prefix}:*`,
  "+@all",
  "-@dangerous",
  "+info",
  "+client|setname",
];

async function createAclUser(prefix: string): Promise<{ name: string; url: string }> {
  const name = `kumiko-acl-${prefix}`;
  await admin.call("ACL", "SETUSER", name, ...aclRules(prefix));
  createdAclUsers.push(name);
  const url = new URL(REDIS_URL);
  url.username = name;
  url.password = ACL_PASSWORD;
  return { name, url: url.toString() };
}

// ACL LOG is how Redis reports a denied command or channel; the app itself only logs it.
async function deniedAttemptsOf(user: string): Promise<string[][]> {
  const log: unknown = await admin.call("ACL", "LOG", "200");
  if (!Array.isArray(log)) throw new Error("ACL LOG returned no list");
  return log
    .filter((entry) => Array.isArray(entry))
    .map((entry) => entry.map(String))
    .filter((fields) => fields[fields.indexOf("username") + 1] === user);
}

function boot(queueNamePrefix: string, env: Record<string, string> = {}): Promise<ProdAppHandle> {
  touchedKeyPatterns.push(`*${queueNamePrefix}*`);
  return suite.bootProd({
    features: [noteFeature, nsProbeFeature],
    env,
    allowPlaintextPii: "test: redis key layout focus, not PII crypto",
    jobs: { queueNamePrefix },
  });
}

function dispatchJob(app: ProdAppHandle, jobName: string): Promise<string> {
  if (app.entrypoint.mode !== "all-in-one") throw new Error("expected the all-in-one entrypoint");
  return app.entrypoint.jobRunner.dispatch(`nsprobe:job:${jobName}`, {});
}

function openQueue(name: string, prefix?: string): Queue {
  const { hostname, port } = new URL(REDIS_URL);
  const connection = { host: hostname, port: Number(port) };
  const queue = new Queue(name, { connection, ...(prefix !== undefined && { prefix }) });
  queue.on("error", () => {});
  openedQueues.push(queue);
  return queue;
}

/** Runs `during` while the "held" job is running; the job goes on when it calls `release`. */
async function whileJobRuns(
  app: ProdAppHandle,
  during: (release: () => void) => Promise<void>,
): Promise<void> {
  const own: Gate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  gate = own;
  heldJobFinished = false;
  await dispatchJob(app, "held");
  await own.started.promise;
  try {
    await during(own.release.resolve);
  } finally {
    own.release.resolve();
  }
}

test("behind a prefix-scoped ACL user all runs without NOPERM, inside the prefix", async () => {
  const queueNamePrefix = testRunQueueNamePrefix("nsacl");
  const prefix = `ns${crypto.randomUUID().slice(0, 8)}`;
  touchedKeyPatterns.push(`${prefix}:*`);
  const acl = await createAclUser(prefix);
  const app = await boot(queueNamePrefix, { REDIS_URL: acl.url, KUMIKO_REDIS_PREFIX: prefix });
  const outside = (keys: string[], expected: string) =>
    keys.filter((key) => !key.startsWith(expected));

  await whileJobRuns(app, async (release) => {
    const lockKeys = await admin.keys(`*kumiko:lock:seq:${queueNamePrefix}:*`);
    expect(lockKeys.length).toBeGreaterThan(0);
    expect(outside(lockKeys, `${prefix}:kumiko:lock:seq:`)).toEqual([]);
    release();
    await waitFor(() => heldJobFinished);
  });

  const frames = await sseFramesAfter(app, async () => {
    const note = { title: "probe" };
    const written = await call(app, "write", "note-probe:write:note:create", note, {
      roles: ["SystemAdmin"],
    });
    expect(written.status).toBe(200);
  });
  expect(frames.length).toBeGreaterThan(0);

  const queue = openQueue(`${queueNamePrefix}-worker`, `${prefix}:bull`);
  const schedulers = await queue.getJobSchedulers();
  expect(schedulers.some((s) => (s.name ?? s.key ?? "").includes("scheduled"))).toBe(true);

  const ownKeys = await admin.keys(`*${queueNamePrefix}*`);
  expect(ownKeys.length).toBeGreaterThan(0);
  expect(outside(ownKeys, `${prefix}:`)).toEqual([]);
  expect(await deniedAttemptsOf(acl.name)).toEqual([]);
});

test("without a Redis prefix the app keeps the unprefixed key layout", async () => {
  const queueNamePrefix = testRunQueueNamePrefix("nsplain");
  const app = await boot(queueNamePrefix);

  await whileJobRuns(app, async () => {
    const keys = await admin.keys(`*${queueNamePrefix}*`);
    const lockKeys = keys.filter((key) => key.startsWith("kumiko:lock:seq:"));
    const bullKeys = keys.filter((key) => key.startsWith(`bull:${queueNamePrefix}-`));
    expect(lockKeys.length).toBeGreaterThan(0);
    expect(keys.length).toBe(lockKeys.length + bullKeys.length);
    expect(bullKeys).toContain(`bull:${queueNamePrefix}-worker:meta`);
  });
});

describe("runProdApp shutdown with a running job", () => {
  test("stop() waits for the running job and takes no new job", async () => {
    const queueNamePrefix = testRunQueueNamePrefix("nsdrain");
    const app = await boot(queueNamePrefix, { KUMIKO_SHUTDOWN_DRAIN_TIMEOUT_MS: "20000" });
    const queue = openQueue(`${queueNamePrefix}-worker`);
    extraJobRuns = 0;

    await whileJobRuns(app, async (release) => {
      expect(await queue.getWorkersCount()).toBe(1);
      let stopped = false;
      const stopping = suite.stopNow(app).then(() => {
        stopped = true;
      });
      // Not "draining": until the worker drops its blocking connection, a BullMQ fetch that
      // already waits may still take one job.
      await waitFor(async () => (await queue.getWorkersCount()) === 0);
      await dispatchJob(app, "extra");
      for (let roundTrip = 0; roundTrip < 5; roundTrip += 1) await admin.ping();
      expect({ stopped, heldJobFinished, extraJobRuns }).toEqual({
        stopped: false,
        heldJobFinished: false,
        extraJobRuns: 0,
      });

      release();
      await stopping;
      expect({ heldJobFinished, extraJobRuns }).toEqual({ heldJobFinished: true, extraJobRuns: 0 });
    });
  });

  test("a job that outlives the configured drain budget does not hold stop() back", async () => {
    const app = await boot(testRunQueueNamePrefix("nsbudget"), {
      KUMIKO_SHUTDOWN_DRAIN_TIMEOUT_MS: "300",
    });

    await whileJobRuns(app, async () => {
      await suite.stopNow(app);
      expect(heldJobFinished).toBe(false);
    });
  });
});

test("an invalid KUMIKO_MAINTENANCE_WINDOW aborts the boot", async () => {
  await expect(
    boot(testRunQueueNamePrefix("nswin"), { KUMIKO_MAINTENANCE_WINDOW: "25:00" }),
  ).rejects.toThrow(/KUMIKO_MAINTENANCE_WINDOW/);
});
