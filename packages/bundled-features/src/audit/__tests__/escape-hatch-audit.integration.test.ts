import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import {
  createNoopProvider,
  type MetricEvent,
  RecordingMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import {
  colleagueOf,
  emptyStackBeforeEachTest,
  outcomeOf,
  runJob,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createEscapeHatchAuditSink, ESCAPE_HATCH_USED_EVENT } from "../escape-hatch-audit-sink.ts";
import { AuditQueries } from "../web/constants.ts";
import { auditSuite } from "./audit-stage.ts";

const UNSAFE_RAW_REASON = "fw#2861 bundled-features integration test — declared unsafeRaw write";
const ACKNOWLEDGE_REASON = "bundled-features integration test — declared cross-tenant read";

const probeFeature = defineFeature("hatch-probe", (r) => {
  r.writeHandler({
    name: "raw-write",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      ctx.db.unsafeRawAllTenants();
      return { isSuccess: true, data: { ok: true } };
    },
    access: { roles: ["User"] },
    escapeHatch: { reason: UNSAFE_RAW_REASON, grants: ["unsafeRaw"] },
  });
  r.writeHandler({
    name: "raw-then-fail",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      ctx.db.unsafeRawAllTenants();
      return writeFailure(new UnprocessableError("handler_rejected"));
    },
    access: { roles: ["User"] },
    escapeHatch: { reason: UNSAFE_RAW_REASON, grants: ["unsafeRaw"] },
  });
  r.job({
    name: "touch-raw",
    trigger: { cron: "0 0 0 1 1 *" },
    concurrency: "skip",
    escapeHatch: { reason: "cron probe reads raw", grants: ["unsafeRaw"] },
    handler: async (_payload, ctx) => {
      ctx.db.unsafeRawAllTenants();
    },
  });
});

const crossTenantProbeFeature = defineFeature("cross-tenant-probe", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "read",
    schema: z.object({}),
    handler: async (_query, ctx) => {
      if (!ctx.systemDb) throw new Error("expected ctx.systemDb on a systemScope() handler");
      const db = ctx.systemDb.acknowledgeCrossTenant(ACKNOWLEDGE_REASON);
      return { tenantId: db.tenantId };
    },
    access: { roles: ["SystemAdmin"] },
  });
});

const CRON_JOB = "hatch-probe:job:touch-raw";
const CROSS_TENANT_READ = "cross-tenant-probe:query:read";
const metricEvents: MetricEvent[] = [];

const { stack, as } = auditSuite({
  features: [probeFeature, crossTenantProbeFeature],
  observability: {
    ...createNoopProvider(),
    meter: new RecordingMeter((event) => metricEvents.push(event)),
  },
  jobs: { consumerLane: "worker", scheduleCronJobs: false },
  extraContext: ({ db }) => ({ _escapeHatchAuditSink: createEscapeHatchAuditSink({ db }) }),
});
emptyStackBeforeEachTest(stack);

const uses = { eventType: ESCAPE_HATCH_USED_EVENT };

describe("the use of an escape hatch in a handler", () => {
  test.each([
    ["is in the audit log", "hatch-probe:write:raw-write", "200"],
    ["survives the rollback", "hatch-probe:write:raw-then-fail", "422 handler_rejected"],
  ])("%s when the dispatch returns", async (_case, handler, outcome) => {
    const admin = as(userOfNewTenant(["Admin"]));
    const user = colleagueOf(admin.user, ["User"]);

    expect(await outcomeOf(await stack.http.write(handler, {}, user))).toBe(outcome);

    const { rows } = await admin.list(uses);
    expect(rows.map(({ type, createdBy, payload }) => ({ type, createdBy, payload }))).toEqual([
      {
        type: ESCAPE_HATCH_USED_EVENT,
        createdBy: user.id,
        payload: { handler, kind: "unsafe-raw", reason: UNSAFE_RAW_REASON, actor: user.id },
      },
    ]);
  });
});

// The dedupe window outlives the emptied store, so each test reads as its own actors.
describe("cross-tenant reads are recorded once per actor and window", () => {
  test("repeated reads by one actor leave one event, the audit page's own reads too", async () => {
    const reader = as(userOfNewTenant(["SystemAdmin"]));
    await reader.read(CROSS_TENANT_READ, {});
    await reader.read(CROSS_TENANT_READ, {});
    await reader.listAllTenants(uses);

    const { rows } = await reader.listAllTenants(uses);
    expect(rows.map(({ payload }) => payload?.["handler"]).sort()).toEqual(
      [AuditQueries.listAllTenants, CROSS_TENANT_READ].sort(),
    );
  });

  test("another actor of the same tenant gets an event of its own", async () => {
    const first = as(userOfNewTenant(["SystemAdmin"]));
    const second = as(colleagueOf(first.user, ["SystemAdmin"]));
    await first.read(CROSS_TENANT_READ, {});
    await second.read(CROSS_TENANT_READ, {});

    const { rows } = await as(userOfNewTenant(["SystemAdmin"])).listAllTenants(uses);
    const actors = rows
      .filter(({ payload }) => payload?.["handler"] === CROSS_TENANT_READ)
      .map(({ payload }) => payload?.["actor"]);
    expect(actors.sort()).toEqual([first.user.id, second.user.id].sort());
  });
});

describe("the use of an escape hatch in a cron", () => {
  const auditedRuns = async () =>
    (await storedEvents(stack.db, { type: ESCAPE_HATCH_USED_EVENT })).filter(
      ({ payload }) => payload["handler"] === CRON_JOB,
    );

  test("three runs write one audit event and count three uses", async () => {
    metricEvents.length = 0;
    for (let run = 0; run < 3; run++) await runJob(stack, CRON_JOB);

    expect(await auditedRuns()).toHaveLength(1);
    const counted = metricEvents.filter(
      ({ name, labels }) =>
        name === "kumiko_escape_hatch_uses_total" &&
        labels?.["handler"] === CRON_JOB &&
        labels["kind"] === "unsafe-raw",
    );
    expect(counted).toHaveLength(3);
  });

  test("a run a user triggered is audited per window, not once per process", async () => {
    await runJob(stack, CRON_JOB);
    await resetEventStore(stack);

    await runJob(stack, CRON_JOB, {}, { triggeredById: "user-1" });
    expect(await auditedRuns()).toHaveLength(1);
  });
});
