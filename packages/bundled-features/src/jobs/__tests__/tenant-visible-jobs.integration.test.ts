// What a tenant reads about its own jobs over HTTP: the state of a run (tenantVisibleRun) and why
// it failed (tenantVisibleFailure), never the error itself.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type EventDef,
  emitEvent,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { type JobRunner, serializeJobSubject } from "@cosmicdrift/kumiko-framework/jobs";
import {
  colleagueOf,
  outcomeOf,
  probeWriteHandler,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { UnrecoverableError } from "bullmq";
import * as z from "zod";
import { isolateTenantRunWrite } from "../job-run-logger.ts";
import { jobRunsTable } from "../job-run-table.ts";
import { tenantJobFailuresTable } from "../tenant-job-failure-table.ts";
import { tenantJobRunsTable } from "../tenant-job-run-table.ts";
import { JobQueries } from "../web/constants.ts";
import { jobsStage, laterWorker, operatorOn } from "./jobs-stage.ts";

const GENERATE = "app:job:generate-texts";
const FLAKY = "app:job:flaky";
const UNRECOVERABLE = "app:job:unrecoverable";
const DECLARED_KEY = "app:errors.generationFailed";
const BUDGET_KEY = "app:errors.budgetExceeded";
// Must never reach the tenant.
const PROVIDER_MESSAGE = "openai 429: prompt 'Herr Schmidt, Kennzeichen B-XY-123' rejected";

const holdStarted = Promise.withResolvers<void>();
const holdReleased = Promise.withResolvers<void>();

const generation = z.object({
  campaignId: z.string(),
  mode: z.enum(["fail", "budget", "hold", "succeed"]),
});
type GenerationMode = z.infer<typeof generation>["mode"];

const appFeature = defineFeature("app", (r) => {
  const piiFree = { piiFields: "none" } as const;
  const startsJob = <S extends z.ZodType<Record<string, unknown>>>(
    name: string,
    schema: S,
    event: EventDef<z.infer<S>>,
  ) =>
    r.writeHandler(
      probeWriteHandler(
        name,
        schema,
        (ctx, payload) =>
          emitEvent(ctx, event, {
            aggregateId: crypto.randomUUID(),
            aggregateType: "job-request",
            expectedVersion: 0,
            payload,
          }).then(() => ({})),
        ["Admin"],
      ),
    );
  const nothing = z.object({});
  startsJob("generate", generation, r.defineEvent("generation-requested", generation, piiFree));
  startsJob("plain", nothing, r.defineEvent("plain-requested", nothing, piiFree));
  startsJob("startFlaky", nothing, r.defineEvent("flaky-requested", nothing, piiFree));

  r.job({
    name: "generateTexts",
    trigger: { on: "generation-requested" },
    tenantVisibleRun: { subjectFields: ["campaignId"] },
    tenantVisibleFailure: { messageKey: DECLARED_KEY, subjectFields: ["campaignId"] },
    handler: async ({ mode }) => {
      if (mode === "budget")
        throw new UnprocessableError("budget_exceeded", { i18nKey: BUDGET_KEY });
      if (mode === "fail") throw new Error(PROVIDER_MESSAGE);
      if (mode === "hold") {
        holdStarted.resolve();
        await holdReleased.promise;
      }
    },
  });
  r.job({ name: "plainJob", trigger: { on: "plain-requested" }, handler: async () => {} });
  // Two attempts, both failing.
  r.job({
    name: "flaky",
    trigger: { on: "flaky-requested" },
    retries: 1,
    tenantVisibleFailure: { messageKey: DECLARED_KEY },
    handler: async () => {
      throw new Error(PROVIDER_MESSAGE);
    },
  });
  r.job({
    name: "unrecoverable",
    trigger: { manual: true },
    retries: 2,
    tenantVisibleRun: {},
    tenantVisibleFailure: { messageKey: "app:errors.unrecoverable" },
    handler: async () => {
      throw new UnrecoverableError("no retry");
    },
  });
  r.job({
    name: "replacing",
    trigger: { manual: true },
    concurrency: "replace",
    tenantVisibleRun: { subjectFields: ["campaignId"] },
    handler: async () => {},
  });
});

const queueNamePrefix = testRunQueueNamePrefix("kumiko-tenant-visible-jobs");
// Enqueues only: a run stays queued until the worker below is started. Row level security is on
// because the run logger writes in job callbacks, outside any request scope, and swallows rejected
// writes: a queued or completed run that reads back proves that its write got through.
const stack = jobsStage(
  [appFeature],
  { rowLevelSecurity: "on", jobs: { consumerLane: undefined, queueNamePrefix } },
  { readRoles: ["PropertyManager"] },
);
const adminOfNewTenant = () => userOfNewTenant(["Admin"]);

type VisibleJob = {
  readonly jobName: string;
  readonly subject: Record<string, unknown> | null;
  readonly status?: string;
  readonly messageKey?: string;
  readonly queuedAt?: string | null;
  readonly startedAt?: string | null;
  readonly finishedAt?: string | null;
};
const listed = async (type: string, user: SessionUser, payload: object) =>
  (await stack.http.queryOk<{ rows: readonly VisibleJob[] }>(type, payload, user)).rows;
const runs = (user: SessionUser, payload: object = {}) =>
  listed(JobQueries.tenantRuns, user, payload);
const failures = (user: SessionUser, payload: object = {}) =>
  listed(JobQueries.failures, user, payload);
const runsOf = (user: SessionUser, campaignId: string) =>
  runs(user, { jobName: GENERATE, subject: { campaignId } });

async function start(user: SessionUser, handler: string, payload: object = {}): Promise<void> {
  await stack.http.writeOk(`app:write:${handler}`, payload, user);
  // The job-trigger event consumer enqueues the job from the stored event.
  await stack.eventDispatcher?.runOnce();
}
const generate = (user: SessionUser, campaignId: string, mode: GenerationMode) =>
  start(user, "generate", { campaignId, mode });
const dispatch = async (job: string, payload: Record<string, unknown>) =>
  stack.jobRunner?.dispatch(job, payload);

async function reaches(user: SessionUser, campaignId: string, status: string): Promise<VisibleJob> {
  let run: VisibleJob | undefined;
  await waitFor(async () => {
    const rows = await runsOf(user, campaignId);
    expect(rows.map((row) => row.status)).toStrictEqual([status]);
    run = rows[0];
  });
  if (!run) throw new Error(`campaign ${campaignId} has no run`);
  return run;
}
async function generated(user: SessionUser, campaignId: string, mode: GenerationMode) {
  await generate(user, campaignId, mode);
  return reaches(user, campaignId, mode === "succeed" ? "completed" : "failed");
}

describe("while no worker runs", () => {
  test("a job reads as queued, whether an event or a dispatch started it", async () => {
    const user = adminOfNewTenant();
    await generate(user, "c1", "succeed");
    const [run] = await runsOf(user, "c1");
    expect(run).toMatchObject({ status: "queued", startedAt: null, finishedAt: null });
    expect(run?.queuedAt).toEqual(expect.any(String));

    await dispatch(GENERATE, { tenantId: user.tenantId, campaignId: "c2", mode: "succeed" });
    expect(await runsOf(user, "c2")).toMatchObject([{ status: "queued" }]);
  });
  test("a job without tenantVisibleRun leaves no run", async () => {
    const user = adminOfNewTenant();
    await start(user, "plain");
    expect(await runs(user)).toEqual([]);
    const jobName = "app:job:plain-job";
    expect(await selectMany(stack.db, tenantJobRunsTable, { jobName })).toEqual([]);
  });
  test("concurrency replace drops the run of the job it removed", async () => {
    const jobName = "app:job:replacing";
    const payload = { tenantId: adminOfNewTenant().tenantId, campaignId: "r1" };
    const first = await dispatch(jobName, payload);
    const second = await dispatch(jobName, payload);
    expect(second).not.toBe(first);
    const rows = await selectMany<{ bullJobId: string }>(stack.db, tenantJobRunsTable, { jobName });
    expect(rows.map((row) => row.bullJobId)).toEqual([String(second)]);
  });
  test("a subject that is no plain value is enqueued without a run", async () => {
    const user = adminOfNewTenant();
    const payload = { tenantId: user.tenantId, campaignId: { nested: true }, mode: "succeed" };
    const bullJobId = await dispatch(GENERATE, payload);
    expect(bullJobId).toEqual(expect.any(String));
    expect(bullJobId).not.toBe("unknown");
    expect(await runs(user)).toEqual([]);
  });
});

describe("with a worker", () => {
  const waiting = adminOfNewTenant();
  let worker: JobRunner | undefined;

  beforeAll(async () => {
    await generate(waiting, "c1", "succeed");
    expect(await runsOf(waiting, "c1")).toMatchObject([{ status: "queued" }]);
    worker = laterWorker(stack, queueNamePrefix);
    await worker.start();
  });
  afterAll(() => worker?.stop());

  describe("the runs", () => {
    test("a waiting job completes, and a later run of its subject replaces it", async () => {
      const first = await reaches(waiting, "c1", "completed");
      expect(first).toMatchObject({
        startedAt: expect.any(String),
        finishedAt: expect.any(String),
      });
      await generate(waiting, "c1", "succeed");
      await waitFor(async () => {
        const rows = await runsOf(waiting, "c1");
        expect(rows).toMatchObject([{ status: "completed" }]);
        expect(rows[0]?.finishedAt).not.toBe(first.finishedAt);
      });
      const subject = serializeJobSubject({ campaignId: "c1" });
      const where = { tenantId: waiting.tenantId, subject };
      expect(await selectMany(stack.db, tenantJobRunsTable, where)).toHaveLength(1);
    });
    test("a job at work reads as running, with its start", async () => {
      const user = adminOfNewTenant();
      await generate(user, "c3", "hold");
      await holdStarted.promise;
      const [run] = await runsOf(user, "c3");
      expect(run).toMatchObject({ status: "running", finishedAt: null });
      expect(run?.startedAt).toEqual(expect.any(String));
      holdReleased.resolve();
      await reaches(user, "c3", "completed");
    });
    test("an unrecoverable error fails at once, although retries are left", async () => {
      const user = adminOfNewTenant();
      await dispatch(UNRECOVERABLE, { tenantId: user.tenantId });
      await waitFor(async () => {
        expect(await runs(user, { jobName: UNRECOVERABLE })).toMatchObject([{ status: "failed" }]);
      });
      expect(await failures(user, { jobName: UNRECOVERABLE })).toHaveLength(1);
    });
    test("a run carries exactly the documented fields", async () => {
      const user = adminOfNewTenant();
      const run = await generated(user, "c1", "succeed");
      const documented = ["finishedAt", "jobName", "queuedAt", "startedAt", "status", "subject"];
      expect(Object.keys(run).sort()).toEqual(documented);
    });
    test("another tenant sees none of them, not even by naming the tenant", async () => {
      const [owner, stranger] = [adminOfNewTenant(), adminOfNewTenant()];
      const namingOwner = { tenantId: owner.tenantId };
      await generated(owner, "c1", "succeed");
      expect(await runs(stranger)).toEqual([]);
      expect(await runs(stranger, namingOwner)).toEqual([]);

      await generated(stranger, "c1", "fail");
      const own = [{ subject: { campaignId: "c1" }, status: "failed" }];
      expect(await runs(stranger, namingOwner)).toMatchObject(own);
      expect(await runsOf(owner, "c1")).toMatchObject([{ status: "completed" }]);
    });
  });

  describe("the failures", () => {
    test("carry the declared key or that of the error, and are read by subject", async () => {
      const user = adminOfNewTenant();
      await generated(user, "c1", "fail");
      await generated(user, "c2", "budget");
      const [plain, budget] = [
        { jobName: GENERATE, subject: { campaignId: "c1" }, messageKey: DECLARED_KEY },
        { jobName: GENERATE, subject: { campaignId: "c2" }, messageKey: BUDGET_KEY },
      ];
      expect(await failures(user)).toHaveLength(2);
      expect(await failures(user, { subject: { campaignId: "c1" } })).toMatchObject([plain]);
      expect(await failures(user, { subject: { campaignId: "c2" } })).toMatchObject([budget]);
      expect(await failures(user, { subject: { campaignId: "unknown" } })).toEqual([]);
    });
    test("another tenant sees none of them, only its own", async () => {
      const [owner, stranger] = [adminOfNewTenant(), adminOfNewTenant()];
      await generated(owner, "c1", "fail");
      await generated(owner, "c2", "fail");
      expect(await failures(stranger)).toEqual([]);
      await generated(stranger, "c1", "fail");
      expect(await failures(stranger)).toMatchObject([{ subject: { campaignId: "c1" } }]);
      expect(await failures(owner)).toHaveLength(2);
    });
    test.each([
      ["failures", JobQueries.failures, DECLARED_KEY],
      ["runs", JobQueries.tenantRuns, '"failed"'],
    ])("the %s never carry the provider message", async (_what, type, shown) => {
      const user = adminOfNewTenant();
      await generated(user, "c1", "fail");
      const raw = await (await stack.http.query(type, {}, user)).text();
      expect(raw).toContain(shown);
      expect(raw).not.toContain(PROVIDER_MESSAGE);
      expect(raw).not.toContain("openai");
    });
    test("a SystemAdmin still sees every failed run with the provider message", async () => {
      const users = [adminOfNewTenant(), adminOfNewTenant()];
      for (const user of users) await generated(user, "c1", "fail");
      const failed = { jobName: GENERATE, status: "failed", limit: 200 };
      await waitFor(async () => {
        const { rows } = await operatorOn(stack).list(failed);
        const ofUsers = users.map(({ id }) => rows.filter((run) => run.triggeredById === id));
        expect(ofUsers.map((ofUser) => ofUser.map((run) => run.error))).toEqual(
          Array(2).fill([expect.stringContaining(PROVIDER_MESSAGE)]),
        );
      });
    });
    test("a later success of the same subject clears the failure", async () => {
      const user = adminOfNewTenant();
      await generated(user, "c1", "fail");
      await generated(user, "c2", "fail");
      await generated(user, "c1", "succeed");
      expect(await failures(user)).toMatchObject([{ subject: { campaignId: "c2" } }]);
    });
    test("only the last attempt of a retried job is recorded", async () => {
      const user = adminOfNewTenant();
      await start(user, "start-flaky");
      await waitFor(async () => {
        expect(await failures(user, { jobName: FLAKY })).toMatchObject([{ subject: null }]);
        // Both attempts are runs of their own, so the single failure is no missing attempt.
        expect(await selectMany(stack.db, jobRunsTable, { jobName: FLAKY })).toHaveLength(2);
      });
      expect(await failures(user, { jobName: FLAKY })).toHaveLength(1);
    });
    test("a corrupt stored subject reads as null instead of failing the list", async () => {
      const user = adminOfNewTenant();
      await insertOne(stack.db, tenantJobFailuresTable, {
        tenantId: user.tenantId,
        jobName: "app:job:corrupt",
        subject: '{"campaignId":"not-an-entry-array"}',
        messageKey: DECLARED_KEY,
        failedAt: Temporal.Now.instant(),
      });
      expect(await failures(user)).toMatchObject([{ jobName: "app:job:corrupt", subject: null }]);
    });
  });
});

const withoutReadRoles = jobsStage([]);
describe.each([
  ["runs", JobQueries.tenantRuns],
  ["failures", JobQueries.failures],
])("read access to the %s", (_what, type) => {
  const at = Temporal.Now.instant();

  test("a fractional limit is rejected", async () => {
    expect((await stack.http.query(type, { limit: 2.5 }, adminOfNewTenant())).status).toBe(400);
  });
  test("a member with a configured app role reads the own tenant, not another one", async () => {
    const [own, other] = [adminOfNewTenant(), adminOfNewTenant()];
    for (const { tenantId } of [own, other]) {
      const row = { tenantId, jobName: "app:job:role-read", subject: null };
      const run = { ...row, bullJobId: tenantId, status: "completed", queuedAt: at, startedAt: at };
      await insertOne(stack.db, tenantJobRunsTable, run);
      await insertOne(stack.db, tenantJobFailuresTable, { ...row, messageKey: DECLARED_KEY });
    }
    const manager = colleagueOf(own, ["PropertyManager"]);
    expect(await listed(type, manager, { jobName: "app:job:role-read" })).toHaveLength(1);
  });
  test("without readRoles the same member is refused", async () => {
    const response = await withoutReadRoles.http.query(
      type,
      {},
      userOfNewTenant(["PropertyManager"]),
    );
    expect(await outcomeOf(response)).toBe("403 access_denied");
  });
});

test("a tenant write outside its scope is swallowed by the logger and stores nothing", async () => {
  const user = adminOfNewTenant();
  const run = { tenantId: user.tenantId, jobName: GENERATE, bullJobId: "x", status: "queued" };
  const unscopedWrite = async () => {
    await insertOne(stack.unscopedDb, tenantJobRunsTable, run);
  };
  await expect(unscopedWrite()).rejects.toThrow(/row-level security/);
  await expect(isolateTenantRunWrite(unscopedWrite, GENERATE, "x")).resolves.toBeUndefined();
  expect(await runs(user)).toEqual([]);
});
