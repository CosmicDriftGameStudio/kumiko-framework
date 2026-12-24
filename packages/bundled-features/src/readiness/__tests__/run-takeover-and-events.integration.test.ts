// Takeover of a stale run and the order of the history on an injected clock, and the events of a
// run: they sit on the run entry only, and the audit log keeps them from a TenantAdmin.

import { describe, expect, test } from "bun:test";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  type EditRelatedListSection,
  pickEmptyStateText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  colleagueOf,
  createManualClock,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createAuditFeature } from "../../audit/feature.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { ReadinessQueries, ReadinessWrites } from "../constants.ts";
import { ScreenTextKeys, systemCheckRunScreen } from "../screens.ts";
import { markEvents, readinessSuite, type StartedRun } from "./readiness-test-stack.ts";

const clock = createManualClock(getTemporal().Now.instant());
const STALE_ADVANCE_MINUTES = 11;

// The worker lane's concurrency in job-runner.ts: this many held runs keep the next job queued.
const WORKER_LANE_CONCURRENCY = 5;

// The worker lane consumes jobs as soon as they are enqueued, so the stale run is held inside its
// probe: it then sits deterministically in "running" while the second start takes over.
const heldProbes: { entered: () => void; released: Promise<void> }[] = [];

function holdNextProbe() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  heldProbes.push({ entered: entered.resolve, released: released.promise });
  return { entered: entered.promise, release: released.resolve };
}

let probeContextKeys: readonly string[] = [];

const fixtureFeature = defineFeature("clock-fixture", (r) => {
  r.requires({ features: ["readiness"] });
  r.translations({ keys: { "clock.area": { en: "Fixture" }, "clock.label": { en: "Check" } } });
  const freeProbe = { cost: "free", area: "clock.area", label: "clock.label" } as const;
  const okVerdict = { status: "ok", message: { key: "clock.label" } } as const;
  r.probe({
    ...freeProbe,
    name: "plain",
    scope: "tenant",
    run: async () => {
      const hold = heldProbes.shift();
      if (hold !== undefined) {
        hold.entered();
        await hold.released;
      }
      return okVerdict;
    },
  });
  r.probe({
    ...freeProbe,
    name: "system-only",
    scope: "system",
    run: async (ctx) => {
      probeContextKeys = Object.keys(ctx);
      return okVerdict;
    },
  });
});

const { stack, runChecks, rowsOfRun, history } = readinessSuite({
  features: [createUserFeature(), createAuditFeature(), fixtureFeature],
  extraContext: { clock },
});

// Job triggers run in the event dispatcher, which the test stack only advances on runOnce.
async function start(user: SessionUser): Promise<StartedRun> {
  const started = await stack.http.writeOk<StartedRun>(ReadinessWrites.runProbes, {}, user);
  await stack.eventDispatcher?.runOnce();
  return started;
}

const statusesOf = async (user: SessionUser) => (await history(user)).map((run) => run.status);

function runResultsEmptyTitleFor(run: Readonly<Record<string, unknown>>): string | undefined {
  const results = systemCheckRunScreen.layout.sections.find(
    (section): section is EditRelatedListSection => section.kind === "relatedList",
  );
  return pickEmptyStateText(results?.emptyState, run)?.title;
}

describe("runs over time", () => {
  test("a stale active run is abandoned and a new run takes over", async () => {
    const admin = userOfNewTenant();
    const held = holdNextProbe();
    const stale = await start(admin);
    await held.entered;

    clock.advance({ minutes: STALE_ADVANCE_MINUTES });
    const fresh = await start(admin);
    held.release();
    await stack.drainJobs();

    expect(fresh.isExisting).toBe(false);
    expect(await history(admin)).toMatchObject([
      { id: fresh.runId, status: "done" },
      { id: stale.runId, status: "abandoned" },
    ]);
    expect(await rowsOfRun(admin, stale.runId)).toEqual([]);
    const staleRun = await stack.http.queryOk<Record<string, unknown>>(
      ReadinessQueries.runDetail,
      { runId: stale.runId },
      admin,
    );
    expect(runResultsEmptyTitleFor(staleRun)).toBe(ScreenTextKeys.latestAbandoned);
  });

  test("a run that started recently stays active although it was requested long ago", async () => {
    const admin = userOfNewTenant();
    // Other tenants' runs occupy every worker slot, so this tenant's run waits as pending.
    const fillers = Array.from({ length: WORKER_LANE_CONCURRENCY }, () => holdNextProbe());
    for (const filler of fillers) {
      await start(userOfNewTenant());
      await filler.entered;
    }
    const target = holdNextProbe();
    const queuedLongAgo = await start(admin);
    expect(await statusesOf(admin)).toEqual(["pending"]);

    clock.advance({ minutes: STALE_ADVANCE_MINUTES });
    for (const filler of fillers) filler.release();
    await target.entered;
    const second = await start(admin);
    target.release();
    await stack.drainJobs();

    expect(second).toEqual({ runId: queuedLongAgo.runId, isExisting: true });
    expect(await statusesOf(admin)).toEqual(["done"]);
  });

  test("the history lists the newer of two runs in the same second first", async () => {
    const admin = userOfNewTenant();
    const nextWholeSecondMs = (Math.floor(clock.now().epochMilliseconds / 1000) + 1) * 1000;
    clock.set(getTemporal().Instant.fromEpochMilliseconds(nextWholeSecondMs));
    const older = await runChecks(admin);
    clock.advance({ milliseconds: 1 });
    const newer = await runChecks(admin);

    expect(newer.isExisting).toBe(false);
    expect((await history(admin)).map((run) => run.id)).toEqual([newer.runId, older.runId]);
  });
});

describe("events of a run", () => {
  type AuditRow = { readonly id: string; readonly aggregateType: string };

  test("a SystemAdmin's run writes only on its entry, stays out of the TenantAdmin's audit log, and gives probes the read-side context", async () => {
    const tenantAdmin = userOfNewTenant();
    const systemAdmin = colleagueOf(tenantAdmin, ["SystemAdmin"]);
    const newEvents = await markEvents(stack);

    const { runId } = await runChecks(systemAdmin);

    const runEvents = await newEvents();
    expect(runEvents.map((event) => [event.type, event.aggregateId])).toEqual([
      ["probe-run.created", runId],
      ["probe-run.updated", runId],
      ["probe-run.updated", runId],
    ]);
    const finished = runEvents[2];
    expect(JSON.stringify(finished?.payload)).toContain("clock-fixture:probe:system-only");
    expect([...probeContextKeys].sort()).toEqual([
      "db",
      "obs",
      "probeRunId",
      "registry",
      "services",
      "tenantId",
      "triggeredByEmail",
      "triggeredByUserId",
      "tz",
    ]);

    const auditRows = async (user: SessionUser, filter = {}) =>
      (await stack.http.queryOk<{ rows: AuditRow[] }>(AuditQueries.list, filter, user)).rows;
    const onlyRuns = { aggregateType: "probe-run" };
    const finishedId = String(finished?.id);
    expect((await auditRows(systemAdmin, onlyRuns)).map((row) => row.id)).toContain(finishedId);
    expect(
      (await auditRows(tenantAdmin)).filter((row) => row.aggregateType === "probe-run"),
    ).toEqual([]);
    expect(await auditRows(tenantAdmin, onlyRuns)).toEqual([]);
    expect(
      await stack.http.queryOk(AuditQueries.details, { id: finishedId }, tenantAdmin),
    ).toBeNull();
  });
});
