// Appended events start jobs through the job-trigger consumer and a real BullMQ worker.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  probeWriteHandler,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createEntity,
  createTextField,
  defineFeature,
  emitEvent,
  type JobDefinition,
  triggeredEventOf,
} from "../../engine/index.ts";

const product = z.object({ product: z.string() });
const firstOf = (aggregateType: string) => ({
  aggregateId: crypto.randomUUID(),
  expectedVersion: 0,
  aggregateType,
});

const runs: Array<{ job: string; trigger: string | undefined; payload: unknown }> = [];
const logged =
  (job: string): JobDefinition["handler"] =>
  async (payload, ctx) => {
    runs.push({ job, trigger: ctx.triggerName, payload });
  };

const orders = defineFeature("orders", (r) => {
  const placed = r.defineEvent("placed", product, { piiFields: "none" });
  const cancelled = r.defineEvent("cancelled", product, { piiFields: "none" });
  for (const event of [placed, cancelled]) {
    r.writeHandler(
      probeWriteHandler(event.name.replace("orders:event:", ""), product, (ctx, payload) =>
        emitEvent(ctx, event, { ...firstOf("order"), payload }),
      ),
    );
  }
  // Short trigger name, qualified at boot against the job's own feature.
  r.job({ name: "audit", trigger: { on: "placed" }, handler: logged("audit") });
  r.job({
    name: "either",
    trigger: { on: ["orders:event:placed", "orders:event:cancelled"] },
    handler: logged("either"),
  });
  r.job({
    name: "typed",
    trigger: { on: [placed.name, cancelled.name] },
    handler: async (payload, ctx) => {
      const event = await triggeredEventOf([placed, cancelled], payload, ctx);
      runs.push({ job: "typed", trigger: event.type, payload: event.payload });
    },
  });
});

const analytics = defineFeature("analytics", (r) => {
  r.defineEvent("user-created", z.object({}), { piiFields: "none" });
  r.job({ name: "order", trigger: { on: "orders:event:placed" }, handler: logged("order") });
  r.job({
    name: "user",
    trigger: { on: "analytics:event:user-created" },
    handler: logged("user"),
  });
});

const itemEntity = createEntity({
  name: "item",
  table: "read_job_trigger_items",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});
const items = defineFeature("items", (r) => {
  const access = { roles: ["TenantAdmin"] };
  r.crud(itemEntity, { write: { access }, read: { access }, verbs: { update: false } });
  r.job({
    name: "changed",
    trigger: { on: ["item.created", "item.deleted"] },
    handler: async (_payload, { triggerEvent, triggerName }) => {
      const payload = [triggerEvent?.aggregateId, typeof triggerEvent?.id];
      runs.push({ job: "changed", trigger: triggerName, payload });
    },
  });
});

type BackoffCase = Pick<JobDefinition, "name" | "retries" | "backoff"> & {
  // One failing attempt, and one expected gap, per entry.
  readonly minGaps: readonly number[];
};
const customExponential = { type: "exponential", delayMs: 50 } as const;
const customFixed = { type: "fixed", delayMs: 300 } as const;
const backoffCases: BackoffCase[] = [
  // No delayMs: the default base delay of 1000ms applies.
  { name: "exponential-default", retries: 3, backoff: "exponential", minGaps: [1000] },
  { name: "exponential-50", retries: 3, backoff: customExponential, minGaps: [50, 100, 200] },
  { name: "fixed-300", retries: 1, backoff: customFixed, minGaps: [300] },
  { name: "without-retries", minGaps: [] },
];
let attempts: Array<{ at: number; attempt: number; finalAttempt: boolean }> = [];

const backoff = defineFeature("backoff", (r) => {
  for (const { minGaps, ...retry } of backoffCases) {
    const trigger = r.defineEvent(retry.name, z.object({}), { piiFields: "none" });
    r.writeHandler(
      probeWriteHandler(retry.name, z.object({}), (ctx) =>
        emitEvent(ctx, trigger, { ...firstOf("backoff"), payload: {} }),
      ),
    );
    r.job({
      ...retry,
      trigger: { on: trigger.name },
      handler: async (_payload, { attempt, finalAttempt }) => {
        attempts.push({ at: Date.now(), attempt, finalAttempt });
        if (attempts.length <= minGaps.length) throw new Error("fails before its last attempt");
      },
    });
  }
});

const stack = setupTestStackForSuite(() => ({
  features: [orders, analytics, items, backoff],
  jobs: { consumerLane: "worker" },
}));
const user = userOfNewTenant();

beforeEach(() => {
  runs.length = 0;
  attempts = [];
});

describe("event trigger", () => {
  test.each([
    ["placed", ["audit", "either", "order", "typed"]],
    ["cancelled", ["either", "typed"]],
  ])("%s runs each job declared for it once, and no other", async (event, jobs) => {
    await stack.http.writeOk(`orders:write:${event}`, { product: "Widget" }, user);
    await stack.drainJobs();
    const run = { trigger: `orders:event:${event}`, payload: { product: "Widget" } };
    const byJob = [...runs].sort((left, right) => left.job.localeCompare(right.job));
    expect(byJob).toEqual(jobs.map((job) => ({ job, ...run })));
  });

  test("several events run a job once per event, each with its own trigger", async () => {
    await stack.http.writeOk("orders:write:placed", { product: "A" }, user);
    await stack.http.writeOk("orders:write:cancelled", { product: "B" }, user);
    await stack.http.writeOk("orders:write:placed", { product: "C" }, user);
    await stack.drainJobs();
    const seenBy = (jobName: string) =>
      runs
        .filter(({ job }) => job === jobName)
        .map(({ trigger, payload }) => `${trigger} ${JSON.stringify(payload)}`)
        .sort();
    const cancelled = 'orders:event:cancelled {"product":"B"}';
    const placed = ["A", "C"].map((name) => `orders:event:placed {"product":"${name}"}`);
    expect(seenBy("order")).toEqual(placed);
    expect(seenBy("either")).toEqual([cancelled, ...placed]);
    expect(seenBy("typed")).toEqual([cancelled, ...placed]);
  });

  test("an entity event carries the created and the deleted row's id", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "items:write:item:create",
      { title: "a" },
      user,
    );
    await stack.drainJobs();
    const created = { job: "changed", trigger: "item.created", payload: [id, "string"] };
    expect(runs).toEqual([created]);
    await stack.http.writeOk("items:write:item:delete", { id }, user);
    await stack.drainJobs();
    expect(runs).toEqual([created, { ...created, trigger: "item.deleted" }]);
  });
});

// BullMQ got `{ type }` without `delay` once and retried immediately. Only lower bounds: the next
// attempt is due at failure time + delay on the clock read here, so they cannot flake.
describe("attempts of an event-triggered job", () => {
  test.each(backoffCases)(
    "$name waits at least $minGaps ms",
    async ({ name, retries = 0, minGaps }) => {
      await stack.http.writeOk(`backoff:write:${name}`, {}, user);
      await stack.drainJobs();
      expect(attempts.map(({ attempt, finalAttempt }) => [attempt, finalAttempt])).toEqual(
        Array.from({ length: minGaps.length + 1 }, (_, index) => [index + 1, index === retries]),
      );
      for (const [index, minGap] of minGaps.entries()) {
        const gap = (attempts[index + 1]?.at ?? 0) - (attempts[index]?.at ?? 0);
        expect(gap).toBeGreaterThanOrEqual(minGap);
      }
    },
  );
});
