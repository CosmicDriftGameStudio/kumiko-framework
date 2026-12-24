// Personal data written by a job counts as written by the request that started it: an anonymous
// root has to declare `personalData: "public-intake"`, whatever path leads from it to the job.

import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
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
  type JobHandlerFn,
} from "../../engine/index.ts";
import { SYSTEM_ROLE } from "../../engine/system-user.ts";
import type { HandlerContext } from "../../engine/types/index.ts";
import { AccessDeniedError, FrameworkReasons } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { jobRunnerStage, manual } from "./job-runner-stage.ts";

const WRITE_DIRECT = "jobsx:job:write-direct";
const RATE_LIMIT = { per: "ip", limit: 1000, windowSeconds: 60 } as const;
const UNSAFE_RAW_REASON =
  "test: proves ctx.systemDb.unsafeRaw()-derived createTenantDb inherits the job's gate";
const valueSchema = z.object({ value: z.string() });

const secretEntity = createEntity({
  name: "secret",
  table: "job_origin_secrets",
  fields: {
    value: createTextField({ personal: "self", find: "none", default: "" }),
  },
});
const secretTable = buildEntityTable(secretEntity);
const secretDirectTable = deriveEntityTableMeta(secretEntity, { source: "unmanaged" });

// The refusals the jobs really ran into: an empty table alone would also be a job that never ran.
const refusals: unknown[] = [];

const writing =
  (write: (value: string, ctx: JobContext) => Promise<unknown>): JobHandlerFn =>
  async (payload, ctx) => {
    try {
      await write(valueSchema.parse(payload).value, ctx);
    } catch (error) {
      if (error instanceof AccessDeniedError) refusals.push(error.details);
      throw error;
    }
  };

const insertSecret = writing((value, ctx) => ctx.db.insertOne(secretDirectTable, { value }));

// ctx.services.jobRunner is typed as the narrow JobRunnerRef (handleEvent only);
// manual dispatch from a handler/job is a dynamic context extension, same
// cast as setup-test-stack-jobs.integration.test.ts.
type ManualDispatchRef = {
  dispatch: (name: string, payload: Record<string, unknown>) => Promise<string>;
};
type JobDispatcher = { readonly services: { readonly jobRunner?: unknown } };
const dispatchJob = (job: string) => (value: string, ctx: JobDispatcher) => {
  const runner = ctx.services.jobRunner as ManualDispatchRef | undefined; // @cast-boundary dynamic-key
  if (!runner) throw new Error("test setup error: ctx.services.jobRunner missing");
  return runner.dispatch(job, { value });
};

const secretsFeature = defineFeature("secrets", (r) => {
  r.entity(secretEntity);
  r.writeHandler({
    name: "create",
    schema: valueSchema,
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(secretTable, secretEntity, { entityName: "secret" });
      return crud.create({ value: event.payload.value }, event.user, ctx.db);
    },
    access: { roles: [SYSTEM_ROLE] },
  });
});

const systemJobFeature = defineFeature("systemjob", (r) => {
  r.systemScope();
  const handler = writing(async (value, ctx) => {
    const raw = ctx.systemDb?.unsafeRaw(UNSAFE_RAW_REASON);
    if (!raw) throw new Error("test setup error: ctx.systemDb missing on a systemScope() job");
    const systemTenantDb = createTenantDb({
      db: raw,
      tenantId: ctx.systemUser.tenantId,
      mode: "system",
      reason: "test reads rows written by a public-intake job in any tenant",
    });
    await systemTenantDb.insertOne(secretDirectTable, { value });
  });
  r.job({ name: "write-systemdb", trigger: manual, handler });
});

type Leak = (value: string, ctx: HandlerContext) => Promise<unknown>;

const jobsFeature = defineFeature("jobsx", (r) => {
  const leaked = r.defineEvent("leaked", valueSchema, { piiFields: "none" });

  r.job({ name: "write-direct", trigger: manual, handler: insertSecret });
  r.job({ name: "on-event", trigger: { on: leaked.name }, handler: insertSecret });
  r.job({ name: "chain", trigger: manual, handler: writing(dispatchJob(WRITE_DIRECT)) });
  const writeForeign = writing(async (value, ctx) => {
    const result = await ctx.dispatch.write("secrets:write:create", { value });
    if (!result.isSuccess) throw new AccessDeniedError(result.error);
  });
  r.job({ name: "write-foreign", trigger: manual, handler: writeForeign });

  const appendLeaked: Leak = (value, ctx) =>
    ctx.events.unsafeAppend({
      aggregateId: crypto.randomUUID(),
      expectedVersion: 0,
      aggregateType: "jobsx-leak",
      type: leaked.name,
      payload: { value },
    });
  const leaks: Record<string, Leak> = {
    dispatch: dispatchJob(WRITE_DIRECT),
    foreign: dispatchJob("jobsx:job:write-foreign"),
    systemdb: dispatchJob("systemjob:job:write-systemdb"),
    chain: dispatchJob("jobsx:job:chain"),
    event: appendLeaked,
  };
  const anonymous = { roles: ["anonymous"] } as const;
  const accessOf = {
    undeclared: anonymous,
    declared: { ...anonymous, personalData: "public-intake" },
    authenticated: { roles: ["Admin"] },
  } as const;
  for (const [path, leak] of Object.entries(leaks)) {
    for (const [variant, access] of Object.entries(accessOf)) {
      r.writeHandler({
        name: `${path}-${variant}`,
        schema: valueSchema,
        handler: async (event, ctx) => {
          await leak(event.payload.value, ctx);
          return { isSuccess: true as const, data: {} };
        },
        access,
        rateLimit: RATE_LIMIT,
      });
    }
  }
  r.queryHandler({
    name: "dispatch-undeclared",
    schema: valueSchema,
    handler: (event, ctx) => dispatchJob(WRITE_DIRECT)(event.payload.value, ctx),
    access: anonymous,
    rateLimit: RATE_LIMIT,
  });
});

const stage = jobRunnerStage();
const queueNamePrefix = stage.queuePrefix();
const stack = setupTestStackForSuite(() => ({
  features: [secretsFeature, jobsFeature, systemJobFeature],
  anonymousAccess: { defaultTenantId: testTenantId(2) },
  jobs: { consumerLane: "worker", queueNamePrefix },
}));

beforeEach(async () => {
  await resetTestTables(stack.db, [secretTable, eventsTable]);
  refusals.length = 0;
});

const secretCount = async () => (await selectMany(stack.db, secretDirectTable)).length;

async function postAnonymously(kind: "write" | "query", type: string) {
  const response = await stack.http.raw("POST", `/api/${kind}`, { type, payload: { value: "x" } });
  expect(response.status).toBe(200);
}

async function expectRefused(kind: "write" | "query", rootHandler: string, job: string) {
  await postAnonymously(kind, rootHandler);
  await expect(stack.drainJobs()).rejects.toThrow(`via job "${job}"`);
  // The whole details: neither the fields nor the target are given away.
  const reason = FrameworkReasons.publicIntakeRequired;
  expect(refusals).toEqual([{ reason, job, rootHandler }]);
  expect(await secretCount()).toBe(0);
}

describe.each([
  ["a job the handler dispatches", "dispatch", WRITE_DIRECT],
  ["a job triggered by an event the handler appends", "event", "jobsx:job:on-event"],
  ["a job's ctx.dispatch.write into a foreign handler", "foreign", "jobsx:job:write-foreign"],
  ["a TenantDb from ctx.systemDb.unsafeRaw()", "systemdb", "systemjob:job:write-systemdb"],
  ["a job dispatched by a job", "chain", WRITE_DIRECT],
])("anonymous root writing through %s", (_path, path, job) => {
  test("is refused without the declaration", () =>
    expectRefused("write", `jobsx:write:${path}-undeclared`, job));

  test("is allowed with the declaration", async () => {
    await postAnonymously("write", `jobsx:write:${path}-declared`);
    await stack.drainJobs();
    expect([await secretCount(), refusals]).toEqual([1, []]);
  });
});

test("an anonymous query dispatching a writing job is refused", () =>
  expectRefused("query", "jobsx:query:dispatch-undeclared", WRITE_DIRECT));

test("a signed-in root needs no declaration", async () => {
  const root = "jobsx:write:dispatch-authenticated";
  await stack.http.writeOk(root, { value: "x" }, TestUsers.admin);
  await stack.drainJobs();
  expect(await secretCount()).toBe(1);
});

test("a legacy job without a stored origin runs ungated", async () => {
  await stack.jobRunner?.dispatch(WRITE_DIRECT, { value: "x" });
  await stack.drainJobs();
  expect(await secretCount()).toBe(1);
});

test("a tampered origin fails the job instead of running it ungated", async () => {
  const queue = stage.openQueue(queueNamePrefix);
  const job = await queue.add(WRITE_DIRECT, { value: "x", _writeOrigin: "not-an-object" });
  await expect(stack.drainJobs()).rejects.toThrow("received an unparseable _writeOrigin");
  expect([await job.getState(), await secretCount()]).toEqual(["failed", 0]);
});
