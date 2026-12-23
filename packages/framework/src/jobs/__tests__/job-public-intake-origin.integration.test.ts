// Every job here is retries:0 so a gated failure surfaces on the first attempt.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  resetTestTables,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import * as z from "zod";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type JobContext,
} from "../../engine/index.ts";
import { SYSTEM_ROLE } from "../../engine/system-user.ts";
import type { HandlerContext, TenantId } from "../../engine/types/index.ts";
import { AccessDeniedError, FrameworkReasons } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

// ctx.services.jobRunner is typed as the narrow JobRunnerRef (handleEvent only);
// manual dispatch from a handler/job is a dynamic context extension, same
// cast as setup-test-stack-jobs.integration.test.ts.
type ManualDispatchRef = {
  dispatch: (name: string, payload: Record<string, unknown>) => Promise<string>;
};
function manualDispatch(ctx: { services: { jobRunner?: unknown } }): ManualDispatchRef | undefined {
  return ctx.services.jobRunner as ManualDispatchRef | undefined; // @cast-boundary dynamic-key
}

// Records every gated failure a PII-writing job actually raised — the only
// way a "blocked" test proves the job ran and was denied, instead of just
// observing the row count that would also be 0 before the job ever fires.
type GatedFailure = { job: string; reason: unknown; details: unknown; message: string };
const gatedFailures: GatedFailure[] = [];

function isAccessDeniedError(err: unknown): err is AccessDeniedError {
  return err instanceof AccessDeniedError;
}

function recordGatedFailure(job: string, err: unknown): never {
  if (isAccessDeniedError(err)) {
    const details = err.details;
    const reason =
      typeof details === "object" && details !== null && "reason" in details
        ? (details as { reason: unknown }).reason
        : undefined;
    gatedFailures.push({ job, reason, details, message: err.message });
  }
  throw err;
}

const TENANT_ID = "00000000-0000-4000-8000-000000000002" as TenantId;
const RATE_LIMIT = { per: "ip", limit: 1000, windowSeconds: 60 } as const;
const QUEUE_NAME_PREFIX = testRunQueueNamePrefix("kumiko-write-origin-test");
const UNSAFE_RAW_REASON =
  "test: proves ctx.systemDb.unsafeRaw()-derived createTenantDb inherits the job's gate";

// --- Feature holding the PII entity + the job's "foreign handler" target ---

const secretEntity = createEntity({
  name: "secret",
  table: "job_origin_secrets",
  fields: {
    value: createTextField({ personal: "self", find: "none", default: "" }),
  },
});
const secretTable = buildEntityTable(secretEntity);
const secretDirectTable = deriveEntityTableMeta(secretEntity, { source: "unmanaged" });

const secretsFeature = defineFeature("secrets", (r) => {
  r.entity(secretEntity);
  r.writeHandler({
    name: "create",
    schema: z.object({ value: z.string() }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(secretTable, secretEntity, { entityName: "secret" });
      return crud.create({ value: event.payload.value }, event.user, ctx.db);
    },
    access: { roles: [SYSTEM_ROLE] },
  });
});

// Inserts the payload value into the PII table; the dispatching root decides if that passes.
const writeSecret = (job: string) => async (payload: Record<string, unknown>, ctx: JobContext) => {
  try {
    await ctx.db.insertOne(secretDirectTable, {
      // @cast-boundary test-fixture
      value: payload["value"] as string, // @cast-boundary test-fixture
    });
  } catch (err) {
    recordGatedFailure(job, err);
  }
};

const valueSchema = z.object({ value: z.string() });
const anonymous = { roles: ["anonymous"] } as const;
const publicIntake = { roles: ["anonymous"], personalData: "public-intake" } as const;

type Variant = "no-declare" | "declare";
type Leak = (value: string, ctx: HandlerContext, variant: Variant) => Promise<unknown>;

// The same anonymous root twice: `<prefix>no-declare` without and `<prefix>declare` with
// the public-intake declaration.
const rootPair = (prefix: string, leak: Leak) =>
  (["no-declare", "declare"] as const).map((variant) => ({
    name: `${prefix}${variant}`,
    schema: valueSchema,
    handler: async (event: { payload: { value: string } }, ctx: HandlerContext) => {
      await leak(event.payload.value, ctx, variant);
      return { isSuccess: true as const, data: { ok: true as const } };
    },
    access: variant === "declare" ? publicIntake : anonymous,
    rateLimit: RATE_LIMIT,
  }));

const dispatchJob =
  (job: string): Leak =>
  async (value, ctx) =>
    manualDispatch(ctx)?.dispatch(job, { value });

const appendEvent =
  (eventType: (variant: Variant) => string): Leak =>
  async (value, ctx, variant) =>
    ctx.events.unsafeAppend({
      aggregateId: crypto.randomUUID(),
      expectedVersion: 0,
      aggregateType: "jobsx-leak",
      type: eventType(variant),
      payload: { value },
    });

// --- Feature owning the jobs under test ---

const jobsFeature = defineFeature("jobsx", (r) => {
  r.defineEvent("leaked", valueSchema, { piiFields: "none" });
  r.defineEvent("sourced-no-declare", valueSchema, { piiFields: "none" });
  r.defineEvent("sourced-declare", valueSchema, { piiFields: "none" });

  const manual = { manual: true } as const;
  r.job({
    name: "write-direct",
    trigger: manual,
    retries: 0,
    handler: writeSecret("jobsx:job:write-direct"),
  });
  r.job({
    name: "write-foreign",
    trigger: manual,
    retries: 0,
    handler: async (payload, ctx) => {
      const result = await ctx.dispatch.write("secrets:write:create", {
        value: payload["value"] as string, // @cast-boundary test-fixture
      });
      if (!result.isSuccess) {
        recordGatedFailure(
          "jobsx:job:write-foreign",
          new AccessDeniedError({ message: result.error.message, details: result.error.details }),
        );
      }
    },
  });
  r.job({
    name: "chain-dispatch",
    trigger: manual,
    retries: 0,
    handler: async (payload, ctx) => {
      await manualDispatch(ctx)?.dispatch("jobsx:job:write-direct", { value: payload["value"] });
    },
  });
  for (const [name, event] of [
    ["on-trigger-no-declare", "sourced-no-declare"],
    ["on-trigger-declare", "sourced-declare"],
    ["on-defined-event", "leaked"],
  ] as const) {
    r.job({
      name,
      trigger: { on: `jobsx:event:${event}` },
      retries: 0,
      handler: writeSecret(`jobsx:job:${name}`),
    });
  }

  const roots = [
    ...rootPair("dispatch-", dispatchJob("jobsx:job:write-direct")),
    ...rootPair("foreign-", dispatchJob("jobsx:job:write-foreign")),
    ...rootPair("chain-", dispatchJob("jobsx:job:chain-dispatch")),
    ...rootPair(
      "trigger-source-",
      appendEvent((variant) => `jobsx:event:sourced-${variant}`),
    ),
    ...rootPair(
      "definedevent-",
      appendEvent(() => "jobsx:event:leaked"),
    ),
  ];
  for (const root of roots) r.writeHandler(root);

  r.queryHandler({
    name: "query-dispatch-no-declare",
    schema: valueSchema,
    handler: async (event, ctx) => {
      await manualDispatch(ctx)?.dispatch("jobsx:job:write-direct", { value: event.payload.value });
      return { ok: true as const };
    },
    access: anonymous,
    rateLimit: RATE_LIMIT,
  });

  r.writeHandler({
    name: "authenticated-dispatch",
    schema: valueSchema,
    handler: async (event, ctx) => {
      await manualDispatch(ctx)?.dispatch("jobsx:job:write-direct", { value: event.payload.value });
      return { isSuccess: true as const, data: { ok: true as const } };
    },
    access: { roles: ["Admin"] },
  });
});

// --- Feature-level r.systemScope() job: proves ctx.systemDb.unsafeRaw()'s
// createTenantDb-derived TenantDb also inherits the job's gate (tenant-db.ts's
// runnerPersonalDataGates, same mechanism pass 1 pinned for handlers). ---

const systemJobFeature = defineFeature("systemjob", (r) => {
  r.systemScope();
  r.job({
    name: "write-systemdb",
    trigger: { manual: true },
    retries: 0,
    handler: async (payload, ctx) => {
      const raw = ctx.systemDb?.unsafeRaw(UNSAFE_RAW_REASON);
      if (!raw) throw new Error("test setup error: ctx.systemDb missing on a systemScope() job");
      try {
        await createTenantDb({
          db: raw,
          tenantId: ctx.systemUser.tenantId,
          mode: "system",
          reason: "test reads rows written by a public-intake job in any tenant",
        }).insertOne(secretDirectTable, { value: payload["value"] as string });
      } catch (err) {
        recordGatedFailure("systemjob:job:write-systemdb", err);
      }
    },
  });
});

const dispatchSystemDbFeature = defineFeature("systemjobdispatch", (r) => {
  const roots = rootPair("", dispatchJob("systemjob:job:write-systemdb"));
  for (const root of roots) r.writeHandler(root);
});

describe("job/event write-origin inheritance", () => {
  const stack = setupTestStackForSuite(() => ({
    features: [secretsFeature, jobsFeature, systemJobFeature, dispatchSystemDbFeature],
    anonymousAccess: { defaultTenantId: TENANT_ID },
    jobs: { consumerLane: "worker", queueNamePrefix: QUEUE_NAME_PREFIX },
  }));

  beforeEach(async () => {
    await resetTestTables(stack.db, [secretTable, eventsTable]);
    gatedFailures.length = 0;
  });

  async function rowCount(): Promise<number> {
    const rows = await selectMany(stack.db, secretDirectTable);
    return rows.length;
  }

  async function post(type: string, value: string, endpoint = "/api/write"): Promise<void> {
    const res = await stack.http.raw("POST", endpoint, { type, payload: { value } });
    expect(res.status).toBe(200);
  }

  // Waits for the job's own gated failure, not just an unchanged row count —
  // rowCount()==0 also holds before the job has run at all, so asserting on
  // it alone would pass even if the gate never fired.
  async function expectBlocked(
    type: string,
    value: string,
    job: string,
    rootHandler: string,
    endpoint = "/api/write",
  ): Promise<void> {
    await post(type, value, endpoint);
    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(gatedFailures.some((f) => f.job === job)).toBe(true);
    });
    const failure = gatedFailures.find((f) => f.job === job);
    expect(failure?.reason).toBe(FrameworkReasons.publicIntakeRequired);
    expect((failure?.details as { job?: string } | undefined)?.job).toBe(job);
    expect((failure?.details as { rootHandler?: string } | undefined)?.rootHandler).toBe(
      rootHandler,
    );
    expect(failure?.details).not.toHaveProperty("fields");
    expect(failure?.details).not.toHaveProperty("target");
    expect(failure?.message).toContain(`via job "${job}"`);
  }

  async function expectAllowed(type: string, value: string): Promise<void> {
    await post(type, value);
    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await rowCount()).toBe(1);
    });
  }

  test.each([
    [
      "ctx.jobRunner.dispatch from an anonymous root",
      "jobsx:write:dispatch-no-declare",
      "jobsx:job:write-direct",
      "leak-dispatch",
    ],
    [
      "job trigger on an event the handler appends",
      "jobsx:write:trigger-source-no-declare",
      "jobsx:job:on-trigger-no-declare",
      "leak-trigger",
    ],
    [
      "job's ctx.dispatch.write into a foreign handler",
      "jobsx:write:foreign-no-declare",
      "jobsx:job:write-foreign",
      "leak-foreign",
    ],
    [
      "job's ctx.systemDb.unsafeRaw()-derived createTenantDb",
      "systemjobdispatch:write:no-declare",
      "systemjob:job:write-systemdb",
      "leak-systemdb",
    ],
    [
      "job chaining (A dispatches B, B writes PII)",
      "jobsx:write:chain-no-declare",
      "jobsx:job:write-direct",
      "leak-chain",
    ],
    [
      "r.defineEvent job trigger via ctx.events.append",
      "jobsx:write:definedevent-no-declare",
      "jobsx:job:on-defined-event",
      "leak-event",
    ],
  ])("%s — blocked without declaration", async (_title, root, job, value) => {
    await expectBlocked(root, value, job, root);
    expect(await rowCount()).toBe(0);
  });

  test("anonymous query root dispatching a PII job — blocked", async () => {
    const root = "jobsx:query:query-dispatch-no-declare";
    await expectBlocked(root, "leak-query-dispatch", "jobsx:job:write-direct", root, "/api/query");
    expect(await rowCount()).toBe(0);
  });

  test.each([
    ["ctx.jobRunner.dispatch from an anonymous root", "jobsx:write:dispatch-declare"],
    ["job trigger on an event the handler appends", "jobsx:write:trigger-source-declare"],
    ["job's ctx.dispatch.write into a foreign handler", "jobsx:write:foreign-declare"],
    ["job's ctx.systemDb.unsafeRaw()-derived createTenantDb", "systemjobdispatch:write:declare"],
    ["job chaining (A dispatches B, B writes PII)", "jobsx:write:chain-declare"],
    ["r.defineEvent job trigger via ctx.events.append", "jobsx:write:definedevent-declare"],
  ])("%s — allowed once declared", async (_title, root) => {
    await expectAllowed(root, `value of ${root}`);
    expect(gatedFailures).toHaveLength(0);
  });

  test("authenticated root dispatching the same job — unaffected", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const res = await stack.app.request("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        type: "jobsx:write:authenticated-dispatch",
        payload: { value: "leak-authenticated" },
      }),
    });
    expect(res.status).toBe(200);
    await waitFor(async () => {
      expect(await rowCount()).toBe(1);
    });
  });

  test("a legacy job dispatched directly (no request context, no _writeOrigin) runs ungated", async () => {
    if (!stack.jobRunner) throw new Error("test setup error: stack.jobRunner missing");
    await stack.jobRunner.dispatch("jobsx:job:write-direct", { value: "leak-legacy" });
    await waitFor(async () => {
      expect(await rowCount()).toBe(1);
    });
  });

  test("a tampered _writeOrigin fails the job closed instead of running ungated", async () => {
    // bullmq bundles its own ioredis; a shared Redis instance's class type
    // doesn't structurally match its ConnectionOptions, but plain
    // host/port/db data does (mirrors job-runner.ts's parseRedisOpts).
    const { host, port, db } = stack.redis.redis.options;
    const queue = new Queue(`${QUEUE_NAME_PREFIX}-worker`, { connection: { host, port, db } });
    try {
      const job = await queue.add("jobsx:job:write-direct", {
        value: "leak-tampered",
        _writeOrigin: "not-an-object",
      });
      await waitFor(async () => {
        const state = await job.getState();
        expect(state).toBe("failed");
      });
      expect(await rowCount()).toBe(0);
    } finally {
      await queue.close();
    }
  });
});
