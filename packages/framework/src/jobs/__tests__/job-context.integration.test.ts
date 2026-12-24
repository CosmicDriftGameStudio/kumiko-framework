// What a job handler finds on its ctx, on a real worker.

import { describe, expect, test } from "bun:test";
import type { ConfigAccessor, ConfigAccessorFactory } from "@cosmicdrift/kumiko-types/config";
import type { NotifyFactory } from "@cosmicdrift/kumiko-types/handlers";
import { requestContext } from "../../api/request-context.ts";
import { createRegistry, type JobContext } from "../../engine/index.ts";
import { type AppContext, SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { createInMemoryFileProvider } from "../../files/in-memory-provider.ts";
import { createPrometheusMeter } from "../../observability/index.ts";
import type { JobRunnerOptions } from "../job-runner.ts";
import { createRunLog, jobFeature, jobRunnerStage } from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const PROBE = "context:job:probe";

type Probe = (ctx: JobContext) => unknown;

async function startProbe(probe: Probe, options?: Partial<JobRunnerOptions>) {
  const seen: unknown[] = [];
  const handler = async (_payload: unknown, ctx: JobContext) => {
    seen.push(await probe(ctx));
  };
  return {
    seen,
    run: await stage.startRunner(jobFeature("context", { probe: { handler } }), options),
  };
}

async function seenByJob(probe: Probe, options?: Partial<JobRunnerOptions>) {
  const { run, seen } = await startProbe(probe, options);
  await run.dispatch(PROBE);
  await run.drained();
  expect([run.errors(), seen.length]).toEqual([[], 1]);
  return seen[0];
}

async function failureOf(probe: Probe) {
  const { run, seen } = await startProbe(probe);
  await run.dispatch(PROBE);
  await run.drained();
  expect([run.failures.length, seen]).toEqual([1, []]);
  return run.errors()[0];
}

describe("dispatch", () => {
  test("runs the job once with exactly the dispatched payload", async () => {
    const log = createRunLog();
    const feature = jobFeature("context", { probe: { handler: log.handler } });
    const run = await stage.startRunner(feature);
    await run.dispatch(PROBE, { reportId: 42 });
    await run.drained();
    expect(log.runs).toEqual([{ tenantId: SYSTEM_TENANT_ID, payload: { reportId: 42 } }]);
  });

  test("an unknown job throws", async () => {
    const run = await stage.startRunner(jobFeature("context", { probe: {} }));
    await expect(run.dispatch("nonexistent:job:missing")).rejects.toThrow("Unknown job");
  });
});

describe("services on ctx", () => {
  test("ctx.services.files reads through the file provider", async () => {
    const provider = createInMemoryFileProvider();
    // A tenant-less dispatch runs as the system tenant, which only reads under its own prefix.
    const key = `${SYSTEM_TENANT_ID}/probe/hello.txt`;
    await provider.write(key, new TextEncoder().encode("hello from files probe"));
    const content = await seenByJob(
      async (ctx) => new TextDecoder().decode(await ctx.services.files?.ref(key).read()),
      { context: { _fileProviderResolver: () => Promise.resolve(provider) } },
    );
    expect(content).toBe("hello from files probe");
  });

  test("ctx.notify is bound to the job's system user and tenant", async () => {
    const calls: unknown[] = [];
    const _notifyFactory: NotifyFactory = (user, tenantId) => async (type, options) => {
      calls.push({ userTenantId: user.tenantId, tenantId, type, to: options.to });
      return { kind: "dispatched", deliveries: [] };
    };
    await seenByJob((ctx) => ctx.notify?.("test-notification", { to: "u1" }), {
      context: { _notifyFactory },
    });
    const boundTo = { userTenantId: SYSTEM_TENANT_ID, tenantId: SYSTEM_TENANT_ID };
    expect(calls).toEqual([{ ...boundTo, type: "test-notification", to: "u1" }]);
  });

  test("a notify the job builds itself goes to its own runner when it names none", async () => {
    const handedOn: unknown[] = [];
    const _notifyFactory: NotifyFactory = (_user, _tenantId, jobDispatcher) => async () => {
      handedOn.push(jobDispatcher?.dispatch);
      return { kind: "dispatched", deliveries: [] };
    };
    const { run } = await startProbe(
      ({ services, systemUser }) =>
        services._notifyFactory?.(systemUser, systemUser.tenantId)("some-notice", { to: "u1" }),
      { context: { _notifyFactory } },
    );
    await run.dispatch(PROBE);
    await run.drained();
    // Compared by its method: the stage hands out a copy of the runner object.
    expect(handedOn).toHaveLength(1);
    expect(handedOn[0]).toBe(run.dispatch);
  });

  test("ctx.config reads through the accessor factory, which receives a db", async () => {
    let receivedDb: unknown;
    const configAccessorFactory: ConfigAccessorFactory = (deps) => {
      receivedDb = deps.db;
      // Stub accessor: only the string-key overload is exercised here.
      return (async (key: string) => `value of ${key}`) as ConfigAccessor;
    };
    const value = await seenByJob((ctx) => ctx.config?.("test:config:probe-key"), {
      context: { configAccessorFactory, db: {} as AppContext["db"] },
    });
    expect(value).toBe("value of test:config:probe-key");
    expect(receivedDb).toBeDefined();
  });

  test("ctx.obs.log keeps the levels, drops debug and merges the child context", async () => {
    const { run } = await startProbe(({ obs: { log } }) => {
      log?.info("log-probe-info", { n: 1 });
      log?.warn("log-probe-warn");
      log?.error("log-probe-error", { ok: false });
      log?.debug("log-probe-debug");
      log?.child({ probe: true }).info("log-probe-child");
    });
    await run.dispatch(PROBE);
    await run.drained();
    const logs = run.completions.flatMap((completion) => completion.logs);
    expect(logs.map(({ level }) => level)).toEqual(["info", "warn", "error", "info"]);
    expect(logs[0]?.message).toContain("log-probe-info");
    expect(logs[3]?.message).toMatch(/log-probe-child.*probe.*true/);
  });

  test("a meter without the standard metrics does not turn a success into a failure", async () => {
    const meter = createPrometheusMeter();
    await seenByJob(() => "ran", { context: { meter } });
    const metric = meter.snapshot().get("kumiko_job_last_success_timestamp_seconds");
    expect(metric?.slots.map(({ labels }) => labels?.["job"])).toStrictEqual([PROBE]);
  });
});

describe("a missing connection fails the run with its cause", () => {
  test("ctx.db without a db connection names the job", async () => {
    let handlerRan = false;
    const error = await failureOf((ctx) => {
      handlerRan = true;
      void ctx.db.unsafeRaw;
    });
    expect(error).toContain("without a db connection");
    expect(error).toContain(PROBE);
    expect(handlerRan).toBe(true);
  });

  test("ctx.dispatch.write before attachDispatcher() names the missing call", async () => {
    expect(await failureOf((ctx) => ctx.dispatch.write("test:write:probe", {}))).toContain(
      "JobContext.write called before dispatcher attached — call attachDispatcher() first",
    );
  });
});

describe("request context of a run", () => {
  test("carries the dispatcher's correlationId and a requestId of its own", async () => {
    const { run, seen } = await startProbe(() => {
      const current = requestContext.get();
      const ownRequestId = current?.requestId !== "req-outer";
      return [current?.correlationId, typeof current?.requestId, ownRequestId];
    });
    const outer = { requestId: "req-outer", correlationId: "carry-me-across-bullmq" };
    await requestContext.run(outer, () => run.dispatch(PROBE));
    await run.drained();
    expect(seen).toEqual([["carry-me-across-bullmq", "string", true]]);
  });

  test("without a dispatching context the fresh requestId is also the correlationId", async () => {
    const seen = await seenByJob(() => {
      const current = requestContext.get();
      return [typeof current?.requestId, current?.requestId === current?.correlationId];
    });
    expect(seen).toEqual(["string", true]);
  });

  test("names the feature by its raw name, as write handlers do", async () => {
    const seen: Array<string | undefined> = [];
    const handler = async () => {
      seen.push(requestContext.get()?.feature);
    };
    const feature = jobFeature("pubSubOrders", { stamp: { handler } });
    const run = await stage.startRunner(feature);
    await run.dispatch("pub-sub-orders:job:stamp");
    await run.drained();
    const registered = createRegistry([feature]).getJobFeature("pub-sub-orders:job:stamp");
    expect([seen, registered]).toStrictEqual([["pubSubOrders"], "pubSubOrders"]);
  });
});
