import { expect } from "bun:test";
import {
  asRawClient,
  createDbConnection,
  createSystemDbView,
  type DbConnection,
} from "@cosmicdrift/kumiko-framework/db";
import {
  bridgeStub,
  type FeatureDefinition,
  type JobContext,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createJobRunner, type JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  seedRow,
  setupTestStackForSuite,
  testDatabaseUrl,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { createJobsFeature } from "../feature.ts";
import { createJobRunLogger } from "../job-run-logger.ts";
import { jobRunsTable } from "../job-run-table.ts";
import { JobHandlers, JobQueries } from "../web/constants.ts";

/** The app features next to jobs, with a worker and the real run logger. */
export function jobsStage(
  features: readonly FeatureDefinition[],
  { jobs, ...options }: Omit<TestStackOptions, "features"> = {},
  jobsOptions: Parameters<typeof createJobsFeature>[0] = {},
): TestStack {
  return setupTestStackForSuite(() => ({
    features: [...features, createJobsFeature(jobsOptions)],
    jobs: { consumerLane: "worker", runLogger: createJobRunLogger, ...jobs },
    ...options,
  }));
}

export type JobRun = {
  readonly id: string;
  readonly jobName: string;
  readonly bullJobId: string;
  readonly status: string;
  readonly duration: number | null;
  readonly error: string | null;
  readonly payload: string | null;
  readonly triggeredById: string | null;
};
type JobRunDetails = JobRun & {
  readonly logs: readonly { readonly level: string; readonly message: string }[];
};
type RunPage = {
  readonly rows: readonly JobRun[];
  readonly nextCursor: string | null;
  readonly total?: number;
};

/** What a SystemAdmin does with job runs over HTTP. */
export function operatorOn(stack: TestStack, operator: SessionUser = TestUsers.systemAdmin) {
  const list = (payload: object = {}) =>
    stack.http.queryOk<RunPage>(JobQueries.list, payload, operator);
  const trigger = (jobName: string, payload?: unknown) =>
    stack.http.writeOk<{ jobName: string; bullJobId: string }>(
      JobHandlers.trigger,
      { jobName, payload },
      operator,
    );
  async function finishedRun(jobName: string, bullJobId: string): Promise<JobRun> {
    let run: JobRun | undefined;
    await waitFor(async () => {
      run = (await list({ jobName })).rows.find((r) => r.bullJobId === bullJobId);
      expect(["completed", "failed"]).toContain(run?.status ?? "missing");
    });
    if (!run) throw new Error(`${jobName} ${bullJobId} has no run`);
    return run;
  }
  return {
    list,
    trigger,
    finishedRun,
    details: (runId: string) =>
      stack.http.queryOk<JobRunDetails | null>(JobQueries.details, { runId }, operator),
    retry: (runId: string) =>
      stack.http.writeOk<{ jobName: string; bullJobId: string; retriedFromRunId: string }>(
        JobHandlers.retry,
        { runId },
        operator,
      ),
    runOf: async (jobName: string, payload?: unknown) =>
      finishedRun(jobName, (await trigger(jobName, payload)).bullJobId),
  };
}

/** A completed run of now, unless `values` say otherwise. */
export async function seedRun(
  db: DbConnection,
  values: Readonly<Record<string, unknown>>,
): Promise<string> {
  const id = crypto.randomUUID();
  await seedRow(db, jobRunsTable, {
    id,
    tenantId: SYSTEM_TENANT_ID,
    jobName: "example:job:seeded",
    bullJobId: id,
    status: "completed",
    attempt: 1,
    startedAt: Temporal.Now.instant(),
    ...values,
  });
  return id;
}

/**
 * A worker on the queues of a stage that only enqueues, for jobs that have to wait first. Takes the
 * database as in production: `stack.db` would see every tenant even with row level security on.
 */
export function laterWorker(
  { unscopedDb: db, registry, redis }: TestStack,
  queueNamePrefix: string,
): JobRunner {
  return createJobRunner({
    registry,
    context: { db },
    redisUrl: redis.redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
    ...createJobRunLogger({ db, registry }),
  });
}

const noopLogger: JobContext["obs"]["log"] = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return noopLogger;
  },
};

/** What the runner hands a job of the admin's tenant, for handlers called without the queue. */
export function jobContext(
  { db: stackDb, registry, search }: TestStack,
  { db = stackDb, systemTenantId = TestUsers.admin.tenantId } = {},
): JobContext {
  const systemUser = TestUsers.admin;
  const systemDb = createTenantDb({
    db,
    tenantId: systemTenantId,
    mode: "system",
    reason: "test runs a job handler directly, across the rows of its tenant",
    grants: {
      unsafeRaw: { reason: "test: job context mirrors systemScope() grant", grants: ["unsafeRaw"] },
      projectionRegistry: registry,
    },
  });
  return {
    db: createTenantDb({ db, tenantId: systemUser.tenantId }),
    registry,
    systemUser,
    systemDb: createSystemDbView(systemDb),
    triggeredBy: null,
    attempt: 1,
    finalAttempt: true,
    defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
    canDefer: false,
    ...bridgeStub({ services: { searchAdapter: search }, log: noopLogger }),
  };
}

/** Runs `work` on a pool of the stage's database whose server cancels statements after 150 ms. */
export async function onCappedPool(
  { db }: TestStack,
  work: (cappedDb: DbConnection) => Promise<unknown>,
): Promise<void> {
  const [current] = await asRawClient(db).unsafe<{ name: string }>(
    "SELECT current_database() AS name",
  );
  const url = new URL(testDatabaseUrl());
  url.pathname = `/${current?.name}`;
  const pool = { url: url.toString(), maxConnections: 2, statementTimeoutMs: 150 };
  const capped = createDbConnection(pool);
  try {
    await work(capped.db);
  } finally {
    await capped.close();
  }
}
