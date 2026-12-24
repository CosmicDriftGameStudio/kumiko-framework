// Dev job runners against real Redis queues. `runners.length` proves nothing about a lane without a
// consumer, so each case dispatches a real job and waits for its side effect.
import { afterEach, describe, expect, test } from "bun:test";
import {
  createJobRunLogger,
  createJobsFeature,
  jobRunsTable,
} from "@cosmicdrift/kumiko-bundled-features/jobs";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { createDispatcher } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite, waitFor, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { startDevJobRunners } from "../job-run-logger.ts";

const notePayload = z.object({ note: z.string() });

/** Same feature and job name every time; `runs` tells which runner executed a job. */
const markFeature = (runs: string[]) =>
  defineFeature("probe", (r) => {
    // No `runIn`: a job without one once got no consumer in the dev server.
    r.job({
      name: "mark",
      trigger: { manual: true },
      handler: async (payload) => void runs.push(notePayload.parse(payload).note),
    });
  });

const sweepFeature = defineFeature("tidy", (r) => {
  r.job({ name: "sweep", trigger: { maintenance: true }, handler: async () => {} });
});

const signedIn = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const noteEntity = createEntity({
  name: "note",
  table: "job_attach_notes",
  // The job's dispatch.write lands on the system tenant; the tenant session must read it back.
  systemRowsReadable: true,
  fields: { text: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const recorded: unknown[] = [];
const notesFeature = defineFeature("jobattach", (r) => {
  r.crud(noteEntity, { write: { access: signedIn }, read: { access: signedIn } });
  r.job({
    name: "record",
    trigger: { manual: true },
    retries: 0,
    escapeHatch: {
      reason: "test job reads the note list as a signed-in user",
      grants: ["systemIdentity"],
    },
    handler: async (payload, { dispatch }) => {
      const { note: text } = notePayload.parse(payload);
      try {
        const { isSuccess } = await dispatch.write("jobattach:write:note:create", { text });
        const list = await dispatch.queryAs(TestUsers.admin, "jobattach:query:note:list", {});
        recorded.push({ isSuccess, list });
      } catch (error) {
        recorded.push(error);
        throw error;
      }
    },
  });
});

const stack = setupTestStackForSuite(() => ({ features: [notesFeature, createJobsFeature()] }));

const running: { stop: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const handle of running.splice(0)) await handle.stop();
});

const newLogger = () => createJobRunLogger({ db: stack.db, registry: stack.registry });
type JobRunLogger = ReturnType<typeof newLogger>;

async function startRunner(
  queueName: string,
  { registry, dispatcher, context }: Pick<typeof stack, "registry" | "dispatcher" | "context">,
) {
  const queueNamePrefix = testRunQueueNamePrefix(queueName);
  const { db, redis } = stack;
  const handle = await startDevJobRunners({
    registry,
    db,
    context,
    redisUrl: redis.redisUrl,
    queueNamePrefix,
    dispatcher,
  });
  running.push(handle);
  expect(handle.runners).toHaveLength(1);
  const [runner] = handle.runners;
  if (runner === undefined) throw new Error("expected a runner");
  return { runner, queueNamePrefix };
}

function startWith(queueName: string, ...features: FeatureDefinition[]) {
  const registry = createRegistry(features);
  // These jobs never call ctx.dispatch, so a dispatcher on a bare context is enough.
  return startRunner(queueName, {
    registry,
    dispatcher: createDispatcher(registry, {}),
    context: {},
  });
}

describe("startDevJobRunners", () => {
  // Shared queue names would let runner B steal the jobs and execute them, since it knows the name.
  test("runs every job, and only on the runner with the matching queue prefix", async () => {
    const runs: string[] = [];
    const runsOfOtherPrefix: string[] = [];
    const { runner } = await startWith("test-iso-a", markFeature(runs), createJobsFeature());
    await startWith("test-iso-b", markFeature(runsOfOtherPrefix), createJobsFeature());

    const notes = Array.from({ length: 10 }, (_, index) => `note-${index}`);
    for (const note of notes) await runner.dispatch("probe:job:mark", { note });

    await waitFor(() => expect([...runs].sort()).toEqual(notes));
    expect(runsOfOtherPrefix).toEqual([]);
  });

  test("runs the jobs of an app without the jobs feature, like production", async () => {
    const runs: string[] = [];
    const { runner } = await startWith("test-no-run-log", markFeature(runs));
    await runner.dispatch("probe:job:mark", { note: "unlogged" });
    await waitFor(() => expect(runs).toEqual(["unlogged"]));
  });

  test("KUMIKO_MAINTENANCE_WINDOW schedules the daily jobs for that time", async () => {
    const { queueNamePrefix } = await withEnv({ KUMIKO_MAINTENANCE_WINDOW: "22:45" }, () =>
      startWith("test-maintenance-window", sweepFeature),
    );
    // BullMQ ends the key of a scheduled run with its due time.
    const [nextRunKey] = await stack.redis.redis.keys(
      `bull:${queueNamePrefix}-worker:repeat:scheduler-tidy-job-sweep:*`,
    );
    const dueAt = new Date(Number(nextRunKey?.split(":").at(-1)));
    expect([dueAt.getUTCHours(), dueAt.getUTCMinutes()]).toEqual([22, 45]);
  });

  test("an invalid KUMIKO_MAINTENANCE_WINDOW stops the start", async () => {
    await withEnv({ KUMIKO_MAINTENANCE_WINDOW: "25:00" }, () =>
      expect(startWith("test-maintenance-invalid", sweepFeature)).rejects.toThrow(
        "KUMIKO_MAINTENANCE_WINDOW",
      ),
    );
  });

  test("a job can write and query through ctx.dispatch", async () => {
    const { runner } = await startRunner("test-attach-dispatcher", stack);
    await runner.dispatch("jobattach:job:record", { note: "from-dev-runner" });

    await waitFor(() => expect(recorded).not.toStrictEqual([]));
    expect(recorded).toEqual([
      {
        isSuccess: true,
        list: expect.objectContaining({
          rows: [expect.objectContaining({ text: "from-dev-runner" })],
        }),
      },
    ]);
  });
});

// BullMQ job ids are only unique per queue, so each run row is resolved by (jobName, bullJobId).
test.each([
  ["the logger that started it", (starter: JobRunLogger) => starter],
  ["a fresh logger without cache", () => newLogger()],
])("two jobs share a bullJobId: %s completes only its own", async (bullJobId, pickLogger) => {
  const starter = newLogger();
  await starter.onJobStart?.("probe:job:other", bullJobId, {});
  await starter.onJobStart?.("probe:job:wanted", bullJobId, {});
  await starter.onJobStart?.("probe:job:later", bullJobId, {});

  await pickLogger(starter).onJobComplete?.("probe:job:wanted", bullJobId, 5, []);

  const rows = await selectMany(stack.db, jobRunsTable, { bullJobId });
  expect(Object.fromEntries(rows.map((row) => [row["jobName"], row["status"]]))).toEqual({
    "probe:job:other": "running",
    "probe:job:wanted": "completed",
    "probe:job:later": "running",
  });
});
