// A job run moves the tenant's job list without polling: the run logger announces
// store_tenant_job_runs to the run's tenant once the row is written, so a refetch on the frame
// already shows the run. Another tenant hears nothing.
//
// The operator's own list (store_job_runs, SystemAdmin) is announced on the system tenant's channel;
// an SSE connection only joins the channel of its session tenant (api/sse-route.ts), so a
// SystemAdmin working in a normal tenant is not covered here.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createJobsFeature, JobQueries } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  defineFeature,
  defineWriteHandler,
  emitEvent,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { setupTestStackFromFeatures } from "../setup-test-stack-from-features.ts";

const TENANT_RUN_SOURCE = "store_tenant_job_runs";

const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const userA = createTestUser({ id: 1, tenantId: tenantA, roles: ["Admin"] });

const appFeature = defineFeature("app", (r) => {
  const syncRequested = r.defineEvent("sync-requested", z.object({ campaignId: z.string() }), {
    piiFields: "none",
  });
  r.writeHandler(
    defineWriteHandler({
      name: "sync",
      description: "Test-only: starts a tenant-visible job.",
      schema: z.object({ campaignId: z.string() }),
      access: { roles: ["Admin"] },
      handler: async (event, ctx) => {
        await emitEvent(ctx, syncRequested, {
          aggregateId: crypto.randomUUID(),
          expectedVersion: 0,
          aggregateType: "sync-request",
          payload: { campaignId: event.payload.campaignId },
        });
        return { isSuccess: true as const, data: { ...event.payload } };
      },
    }),
  );
  r.job({
    name: "syncCampaign",
    trigger: { on: "sync-requested" },
    tenantVisibleRun: { subjectFields: ["campaignId"] },
    handler: async () => {},
  });
});

type Frame = { readonly type: string; readonly data: Record<string, unknown> };
type RunRows = { readonly rows: readonly { readonly status: string }[] };

let stack: TestStack;
let framesOfA: Frame[] = [];
let framesOfB: Frame[] = [];

beforeAll(async () => {
  stack = await setupTestStackFromFeatures([appFeature, createJobsFeature()], {
    jobs: { consumerLane: "worker" },
  });
  const record = (into: () => Frame[]) => (event: { type: string; data: unknown }) =>
    into().push({ type: event.type, data: event.data as Record<string, unknown> });
  stack.sseBroker.addClient(
    tenantChannel(tenantA),
    record(() => framesOfA),
    () => {},
  );
  stack.sseBroker.addClient(
    tenantChannel(tenantB),
    record(() => framesOfB),
    () => {},
  );
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  framesOfA = [];
  framesOfB = [];
});

describe("job run live source", () => {
  test("a finished run is announced to its tenant and the refetch lists it", async () => {
    await stack.http.writeOk("app:write:sync", { campaignId: "campaign-1" }, userA);
    await stack.drainJobs();

    const runFrames = framesOfA.filter(
      (frame) => frame.data["aggregateType"] === TENANT_RUN_SOURCE,
    );
    expect(runFrames.length).toBeGreaterThan(0);
    expect(runFrames[0]?.type).toBe("source.changed");
    expect("id" in (runFrames[0]?.data ?? {})).toBe(false);

    const listed = await stack.http.queryOk<RunRows>(JobQueries.tenantRuns, {}, userA);
    expect(listed.rows.map((row) => row.status)).toEqual(["completed"]);
  });

  test("another tenant hears nothing", async () => {
    await stack.http.writeOk("app:write:sync", { campaignId: "campaign-2" }, userA);
    await stack.drainJobs();

    expect(framesOfB).toEqual([]);
  });
});
