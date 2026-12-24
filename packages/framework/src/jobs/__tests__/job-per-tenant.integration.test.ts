// perTenant: a wrapper job fans out one child job per active tenant.

import { describe, expect, test } from "bun:test";
import { createBarrier, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature, type JobDefinition } from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import {
  createRunLog,
  cronTicks,
  everySecond,
  jobFeature,
  jobRunnerStage,
} from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const JOB = "fan:job:out";
const ONE = testTenantId(701);
const TWO = testTenantId(702);
const activeTenants = (...tenants: string[]) => ({ getActiveTenantIds: async () => tenants });

const fanoutFeature = (definition: Partial<JobDefinition>) =>
  jobFeature("fan", { out: { perTenant: true, ...definition }, control: {} });

describe("which tenants a fan-out covers", () => {
  const withSystem = { includeSystemTenant: true };
  const onlyOne = { onlyTenants: [ONE] };

  test.each<[string, Partial<JobDefinition>, string[], string[]]>([
    ["every active tenant", {}, [ONE, TWO], [ONE, TWO]],
    ["not an active system tenant", {}, [ONE, SYSTEM_TENANT_ID], [ONE]],
    ["includeSystemTenant adds it", withSystem, [ONE, TWO], [ONE, TWO, SYSTEM_TENANT_ID]],
    ["never twice", withSystem, [ONE, SYSTEM_TENANT_ID], [ONE, SYSTEM_TENANT_ID]],
    ["onlyTenants narrows", onlyOne, [ONE, TWO], [ONE]],
    ["onlyTenants skips a listed inactive tenant", onlyOne, [TWO], []],
  ])("%s", async (_name, definition, active, expected) => {
    const log = createRunLog();
    const feature = fanoutFeature({ ...definition, handler: log.handler });
    const run = await stage.startRunner(feature, activeTenants(...active));
    await run.dispatch(JOB, { n: 7 });
    await run.drained();
    expect(log.tenants()).toEqual([...expected].sort());
    expect(log.runs.map(({ payload }) => payload["n"])).toEqual(expected.map(() => 7));
    await run.dispatch("fan:job:control");
    await run.drained();
    expect(run.completions.at(-1)?.name).toBe("fan:job:control");
  });

  test("a child carries the priority of its definition", async () => {
    const run = await stage.startRunner(fanoutFeature({ priority: 7 }), activeTenants(ONE, TWO));
    await run.dispatch(JOB);
    await run.drained();
    const children = (await run.queue.getJobs(["completed"])).filter(({ name }) => name === JOB);
    expect(children.map(({ opts }) => opts.priority)).toStrictEqual([7, 7]);
  });
});

describe("no source for the active tenants", () => {
  test("nothing fans out and the worker stays alive", async () => {
    const run = await stage.startRunner(fanoutFeature({}));
    await run.dispatch(JOB);
    await run.drained();
    await run.dispatch("fan:job:control");
    await run.drained();
    expect(run.completions.map(({ name }) => name)).toEqual(["fan:job:control"]);
  });

  test("with the tenant feature mounted the failure names the missing context.db", async () => {
    const tenantFeature = defineFeature("tenant", (r) => {
      r.queryHandler({
        name: "active-tenant-ids",
        schema: z.object({}),
        handler: async () => [],
        access: { roles: ["system"] },
      });
    });
    const run = await stage.startRunner([tenantFeature, fanoutFeature({})]);
    await run.dispatch(JOB);
    await waitFor(() => expect(run.failures).toHaveLength(1));
    expect(run.errors()[0]).toContain("context.db");
    expect(run.errors()[0]).not.toContain("requires either options.getActiveTenantIds");
  });
});

describe("one fan-out per trigger", () => {
  test("a wrapper run twice for one trigger keeps one child per tenant", async () => {
    const log = createRunLog();
    const feature = fanoutFeature({ handler: log.handler });
    const run = await stage.startRunner(feature, activeTenants(ONE, TWO));
    const wrapperId = "fixed-wrapper-run";
    // The children's ids derive from the wrapper's id, so a rerun under it finds them again.
    for (const _run of ["first", "rerun"]) {
      await (await run.queue.getJob(wrapperId))?.remove();
      await run.queue.add(`_perTenant:${JOB}`, {}, { jobId: wrapperId });
      await run.drained();
      expect(await run.queue.getJobState(wrapperId)).toBe("completed");
      expect(log.tenants()).toEqual([ONE, TWO]);
    }
  });

  test("two instances fan out each cron tick once, and every tick anew", async () => {
    const log = createRunLog();
    const feature = fanoutFeature({ trigger: everySecond, handler: log.handler });
    let ticks = 0;
    const options = {
      queueNamePrefix: stage.queuePrefix(),
      // Later ticks find no tenant, so the log stays exactly the first two fan-outs.
      getActiveTenantIds: async () => {
        ticks += 1;
        return ticks <= 2 ? [ONE, TWO] : [];
      },
    };
    const first = await stage.startRunner(feature, options);
    await stage.startRunner(feature, options);
    // Both starts upsert the same scheduler; a second entry would be a second timer.
    expect(await first.queue.getJobSchedulersCount()).toBe(1);
    await waitFor(() => {
      expect(ticks).toBeGreaterThanOrEqual(3);
      expect(log.runs.length).toBeGreaterThanOrEqual(4);
    }, cronTicks);
    expect(log.tenants()).toEqual([ONE, ONE, TWO, TWO]);
    // One wrapper job per second: a second timer would run two for the same tick.
    const completed = await first.queue.getJobs(["completed"]);
    const wrappers = completed.filter(({ name }) => name === `_perTenant:${JOB}`);
    const tickSeconds = wrappers.map(({ id }) => id?.split(":").at(-1));
    expect(wrappers.length).toBeGreaterThanOrEqual(2);
    expect(new Set(tickSeconds).size).toBe(wrappers.length);
  });

  test("the children of one fan-out spread over both instances", async () => {
    // One worker runs five jobs at a time, so six at once need both instances.
    const sixAtOnce = createBarrier({ expected: 6 });
    const tenants = Array.from({ length: 12 }, (_, index) => testTenantId(710 + index));
    const options = { queueNamePrefix: stage.queuePrefix(), ...activeTenants(...tenants) };
    const startInstance = async () => {
      const log = createRunLog();
      const handler: JobDefinition["handler"] = async (payload, ctx) => {
        await log.handler(payload, ctx);
        await sixAtOnce.arrive();
      };
      return { log, run: await stage.startRunner(fanoutFeature({ handler }), options) };
    };
    const [first, second] = [await startInstance(), await startInstance()];
    await first.run.dispatch(JOB);
    await first.run.drained();
    const ranOn = [first.log.tenants(), second.log.tenants()];
    expect(ranOn.flat().sort()).toEqual([...tenants].sort());
    expect(ranOn).not.toContainEqual([]);
  });
});
