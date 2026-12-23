// buildRetryBullOpts only passed `{ type }` to BullMQ, never
// `delay` — BullMQ's fixed/exponential backoff strategies compute
// NaN/undefined without it (falsy), so a job with `backoff` set retried
// immediately instead of waiting. These tests assert real inter-attempt
// gaps via a real HTTP write that appends an event, which triggers the job
// through `trigger.on` via the job-trigger event consumer.
//
// Only lower bounds are asserted (never upper) — BullMQ schedules the next
// attempt at failureTime + delay using the same wall clock this test reads,
// so a >= assertion is flake-free without inflating the wait budget.

import { beforeEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature, emitEvent, type JobDefinition } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

type Case = {
  name: string;
  retries: number;
  backoff: JobDefinition["backoff"];
  // One failing attempt, and one expected gap, per entry.
  minGaps: number[];
};

const cases: Case[] = [
  // No delayMs: the default base delay of 1000ms applies.
  { name: "exponential-default", retries: 3, backoff: "exponential", minGaps: [1000] },
  {
    name: "exponential-custom",
    retries: 3,
    backoff: { type: "exponential", delayMs: 50 },
    minGaps: [50, 100, 200],
  },
  { name: "fixed-custom", retries: 1, backoff: { type: "fixed", delayMs: 300 }, minGaps: [300] },
];

const startsByJob = new Map<string, number[]>(cases.map(({ name }) => [name, []]));

const backoffFixtureFeature = defineFeature("backofffixture", (r) => {
  for (const { name, retries, backoff, minGaps } of cases) {
    const trigger = r.defineEvent(`trigger-${name}`, z.object({}), { piiFields: "none" });
    r.writeHandler({
      name: `trigger-${name}`,
      schema: z.object({}),
      handler: async (_event, ctx) => {
        await emitEvent(ctx, trigger, {
          aggregateId: crypto.randomUUID(),
          expectedVersion: 0,
          aggregateType: `trigger-${name}-request`,
          payload: {},
        });
        return { isSuccess: true as const, data: {} };
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    });
    r.job({
      name,
      trigger: { on: `backofffixture:event:trigger-${name}` },
      retries,
      backoff,
      handler: async () => {
        const starts = startsByJob.get(name) ?? [];
        starts.push(Date.now());
        if (starts.length <= minGaps.length) throw new Error(`fails on attempt ${starts.length}`);
      },
    });
  }
});

const stack = setupTestStackForSuite(() => ({
  features: [backoffFixtureFeature],
  jobs: { consumerLane: "worker" },
}));

beforeEach(() => {
  for (const starts of startsByJob.values()) starts.length = 0;
});

describe("job backoff waits between retries", () => {
  test.each(cases)("$name waits at least $minGaps ms", async ({ name, minGaps }) => {
    await stack.http.writeOk(`backofffixture:write:trigger-${name}`, {}, TestUsers.admin);

    await stack.drainJobs();
    const starts = startsByJob.get(name) ?? [];
    expect(starts).toHaveLength(minGaps.length + 1);

    for (const [index, minGap] of minGaps.entries()) {
      expect((starts[index + 1] ?? 0) - (starts[index] ?? 0)).toBeGreaterThanOrEqual(minGap);
    }
  });
});
