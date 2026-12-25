// What operators see of a run: the failure hook, the process log and the last-success metric.

import { describe, expect, test } from "bun:test";
import { buildServer } from "../../api/server.ts";
import { createRegistry, type JobDefinition } from "../../engine/index.ts";
import type { Logger } from "../../logging/types.ts";
import { createNoopProvider, createPrometheusMeter } from "../../observability/index.ts";
import { registerStandardMetrics } from "../../observability/standard-metrics.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { UNKNOWN_JOB_DEFER_COUNT_KEY, UNKNOWN_JOB_MAX_DEFERS } from "../job-defer.ts";
import type { JobRunnerOptions } from "../job-runner.ts";
import { jobFeature, jobRunnerStage } from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const JOB = "report:job:work";
const FAILS = "report:job:fails";
const WRAPPER = `_perTenant:${JOB}`;
const METRIC = "kumiko_job_last_success_timestamp_seconds";
const tenants = [testTenantId(751), testTenantId(752)];

const feature = (work: Partial<JobDefinition>) => {
  const fails = async () => {
    throw new Error("intentional failure");
  };
  return jobFeature("report", { work, fails: { handler: fails } });
};

async function startWork(
  definition: Partial<JobDefinition> = {},
  options: Partial<JobRunnerOptions> = {},
) {
  const errors: Array<{ msg: string; data: Record<string, unknown> | undefined }> = [];
  const components: unknown[] = [];
  const log: Logger = {
    error: (msg, data) => {
      errors.push({ msg, data });
    },
    warn: () => {},
    info: () => {},
    debug: () => {},
    child: (bindings) => {
      components.push(bindings["component"]);
      return log;
    },
  };
  const meter = createPrometheusMeter();
  registerStandardMetrics(meter);
  const run = await stage.startRunner(feature(definition), { context: { log, meter }, ...options });
  return {
    run,
    meter,
    errors,
    components,
    failedLines: () => errors.filter(({ msg }) => msg === "job failed").map(({ data }) => data),
    stamps: () => {
      const slots = meter.snapshot().get(METRIC)?.slots ?? [];
      return slots.map((slot) => ({
        job: slot.labels?.["job"],
        at: "value" in slot ? slot.value : Number.NaN,
      }));
    },
  };
}

// These fail before the handler's span exists, and must reach the hook and the log all the same.
describe("a failure before the handler", () => {
  test.each([
    ["an unknown job", "", undefined],
    ["the perTenant wrapper of an unknown job", "_perTenant:", async () => tenants],
  ])(
    "%s that no runner picked up in time fails once and for good",
    async (_title, wrapper, getActiveTenantIds) => {
      const { run, failedLines } = await startWork({}, { getActiveTenantIds });
      const name = `${wrapper}report:job:missing`;
      await run.queue.add(name, { [UNKNOWN_JOB_DEFER_COUNT_KEY]: UNKNOWN_JOB_MAX_DEFERS });
      await run.drained();
      expect(run.failures).toMatchObject([{ name, error: "Unknown job: report:job:missing" }]);
      expect(failedLines()).toMatchObject([{ job: name, attempt: 1, final: true }]);
    },
  );

  test("a perTenant job without a tenant resolver names the missing option", async () => {
    const { run } = await startWork({ perTenant: true });
    await run.dispatch(JOB);
    await run.drained();
    expect(run.failures).toHaveLength(1);
    expect(run.errors()[0]).toContain("requires either options.getActiveTenantIds");
  });

  test("a throwing onJobStart does not leave the sequential lock behind", async () => {
    let starts = 0;
    const onJobStart = () => {
      starts += 1;
      if (starts === 1) throw new Error("run log unreachable");
    };
    let handlerRuns = 0;
    const handler = async () => {
      handlerRuns += 1;
    };
    const { run, failedLines } = await startWork(
      { runOnBoot: true, concurrency: "sequential", handler },
      { onJobStart },
    );
    await run.drained();
    expect([starts, handlerRuns]).toEqual([1, 0]);
    expect(run.failures).toMatchObject([{ name: JOB, error: "run log unreachable" }]);
    expect(failedLines()).toHaveLength(1);
    await run.dispatch(JOB);
    await run.drained();
    expect(handlerRuns).toBe(1);
  });

  test("a throwing onJobFailed does not replace the original error", async () => {
    let hookCalls = 0;
    const { run, failedLines } = await startWork(
      { runOnBoot: true },
      {
        onJobStart: () => {
          throw new Error("run log unreachable");
        },
        onJobFailed: () => {
          hookCalls += 1;
          throw new Error("failure sink unreachable");
        },
      },
    );
    await run.drained();
    expect(hookCalls).toBe(1);
    const failed = await run.queue.getFailed();
    expect(failed.map(({ failedReason }) => failedReason)).toEqual(["run log unreachable"]);
    expect(failedLines()).toHaveLength(1);
  });

  test("a perTenant wrapper that spent its budget via _priorAttempts is final", async () => {
    const { run, failedLines } = await startWork({ perTenant: true, retries: 1 });
    await run.queue.add(WRAPPER, { _priorAttempts: 1 });
    await run.drained();
    expect(run.failures).toHaveLength(1);
    expect(failedLines()).toMatchObject([{ attempt: 2, final: true }]);
  });
});

describe("process log", () => {
  const boom = async () => {
    throw new Error("boom");
  };
  const lookupDown = async () => {
    throw new Error("tenant lookup down");
  };

  test.each<[string, Partial<JobDefinition>, string, string, boolean[]]>([
    ["throwing handler", { retries: 2, handler: boom }, JOB, "boom", [false, false, true]],
    [
      "failing tenant lookup",
      { retries: 1, perTenant: true },
      WRAPPER,
      "tenant lookup down",
      [false, true],
    ],
  ])(
    "a %s logs each attempt without the payload",
    async (_title, definition, job, error, final) => {
      const options = { getActiveTenantIds: lookupDown };
      const { run, errors, components, failedLines } = await startWork(definition, options);
      const jobId = await run.dispatch(JOB, { secret: "payload-secret-value" });
      await run.drained();
      expect(failedLines()).toMatchObject(
        final.map((isFinal, index) => ({ job, jobId, error, attempt: index + 1, final: isFinal })),
      );
      expect(components).toContain("job-runner");
      expect(JSON.stringify(errors)).not.toContain("payload-secret-value");
    },
  );

  test("ctx.obs.log.error is written redacted, with job and run but without its data", async () => {
    const { run, errors } = await startWork({
      handler: async (_payload, ctx) => {
        ctx.obs.log.error("send to ops@example.com failed", { token: "data-secret" });
      },
    });
    const runId = await run.dispatch(JOB);
    await run.drained();
    const data = { job: JOB, runId, level: "error" };
    expect(errors).toEqual([{ msg: "send to [redacted-address] failed", data }]);
  });
});

describe(METRIC, () => {
  test("a success stamps, a later one advances the stamp, a failure leaves no series", async () => {
    const { run, stamps } = await startWork();
    const before = Date.now() / 1000;
    // Its own job name: a stamp of an earlier success would hide one set by the failure.
    await run.dispatch(FAILS);
    await run.dispatch(JOB);
    await run.drained();
    expect(run.errors()).toEqual(["intentional failure"]);
    const [first, ...others] = stamps();
    expect([first?.job, others]).toStrictEqual([JOB, []]);
    expect(first?.at).toBeGreaterThanOrEqual(before);
    expect(first?.at).toBeLessThanOrEqual(Date.now() / 1000 + 1);

    await run.dispatch(JOB);
    await run.drained();
    expect(stamps()[0]?.at).toBeGreaterThan(first?.at ?? Number.NaN);
  });

  test("a throwing onJobComplete leaves the stamp of the run that succeeded", async () => {
    const onJobComplete = () => {
      throw new Error("observer hook failure");
    };
    const { run, stamps } = await startWork({}, { onJobComplete });
    await run.dispatch(JOB);
    await run.drained();
    expect(run.failures.map(({ name }) => name)).toEqual([JOB]);
    expect(stamps()[0]?.at).toBeGreaterThan(0);
  });

  test("a perTenant job stamps through its children, never under the wrapper's name", async () => {
    const getActiveTenantIds = async () => tenants;
    const { run, stamps } = await startWork({ perTenant: true }, { getActiveTenantIds });
    await run.dispatch(JOB);
    await run.drained();
    expect(run.completions).toHaveLength(tenants.length);
    expect(stamps().map(({ job }) => job)).toStrictEqual([JOB]);
  });

  test("reaches the /metrics output of a server that shares the meter", async () => {
    const { run, meter } = await startWork();
    await run.dispatch(JOB);
    await run.drained();
    const { app } = buildServer({
      registry: createRegistry([feature({})]),
      context: {},
      jwtSecret: "job-last-success-test-secret-minimum-32-chars!!",
      observability: { ...createNoopProvider(), meter },
      metrics: {},
    });
    const response = await app.request("/metrics");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain(`# TYPE ${METRIC} gauge`);
    expect(body).toContain(`${METRIC}{job="${JOB}"} `);
  });
});
