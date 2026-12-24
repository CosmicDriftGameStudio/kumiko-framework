// The system check end to end: the write starts a run, the worker job fills it after commit, and
// the queries behind the screen show each caller only the rows they may see.

import { describe, expect, test } from "bun:test";
import { defineFeature, ProbeFailure } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { PROBE_TARGET_CONCURRENCY, ProbeTextKeys, ReadinessWrites } from "../constants.ts";
import { SYSTEM_CHECK_SCREEN_QN } from "../screens.ts";
import { type ProbeRow, readinessSuite, type StartedRun } from "./readiness-test-stack.ts";

const SECRET_IN_ERROR = "super-secret-smtp-password";
const TARGET_COUNT = PROBE_TARGET_CONCURRENCY + 2;

let paidRuns = 0;
let targetsInFlight = 0;
let maxTargetsInFlight = 0;
const okVerdict = { status: "ok", message: { key: "fixture.ok" } } as const;

const fixtureFeature = defineFeature("probe-fixture", (r) => {
  r.requires({ features: ["readiness"] });
  r.translations({
    keys: {
      "fixture.area": { en: "Fixture" },
      "fixture.label": { en: "Fixture check" },
      "fixture.ok": { en: "fine" },
      "fixture.fail": { en: "broken" },
    },
  });
  const tenantProbe = {
    area: "fixture.area",
    label: "fixture.label",
    scope: "tenant",
    cost: "free",
    fixScreen: SYSTEM_CHECK_SCREEN_QN,
  } as const;
  r.probe({ ...tenantProbe, name: "free-tenant", run: async () => okVerdict });
  r.probe({ ...tenantProbe, name: "free-system", scope: "system", run: async () => okVerdict });
  r.probe({
    ...tenantProbe,
    name: "paid-tenant",
    cost: "paid",
    run: async () => {
      paidRuns += 1;
      return okVerdict;
    },
  });
  r.probe({
    ...tenantProbe,
    name: "hanging",
    timeoutMs: 50,
    run: () => new Promise(() => undefined),
  });
  r.probe({
    ...tenantProbe,
    name: "throwing",
    run: async () => {
      throw new Error(`login failed with ${SECRET_IN_ERROR}`);
    },
  });
  r.probe({
    ...tenantProbe,
    name: "many-targets",
    targets: async () =>
      Array.from({ length: TARGET_COUNT }, (_, index) => ({
        id: `target-${index}`,
        label: { key: "fixture.label" },
      })),
    run: async () => {
      targetsInFlight += 1;
      maxTargetsInFlight = Math.max(maxTargetsInFlight, targetsInFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      targetsInFlight -= 1;
      return okVerdict;
    },
  });
  r.probe({
    ...tenantProbe,
    name: "explained",
    run: async () => {
      throw new ProbeFailure({ key: "fixture.fail" });
    },
  });
});

const { stack, runChecks, latestRows, checkedRows, summary, rowsOfRun, history } = readinessSuite({
  features: [fixtureFeature],
});

const rowOf = (rows: readonly ProbeRow[], name: string) =>
  rows.find((row) => row.probe === `probe-fixture:probe:${name}`);
const hasBuiltInRows = (rows: readonly ProbeRow[]) =>
  rows.some((row) => row.probe.startsWith("readiness:probe:"));

describe("results of a run", () => {
  test("a TenantAdmin run shows tenant probes only and explains each failure without the raw error", async () => {
    const admin = userOfNewTenant();
    paidRuns = 0;

    const rows = await checkedRows(admin);

    expect(rowOf(rows, "free-tenant")?.status).toBe("ok");
    expect(rowOf(rows, "free-system")).toBeUndefined();
    expect(hasBuiltInRows(rows)).toBe(false);
    expect(rowOf(rows, "paid-tenant")).toMatchObject({
      status: "skipped",
      message: { i18nKey: ProbeTextKeys.paidNotRequested },
    });
    expect(paidRuns).toBe(0);
    expect(rowOf(rows, "hanging")).toMatchObject({
      status: "failed",
      message: { i18nKey: ProbeTextKeys.timeout },
    });
    expect(rowOf(rows, "throwing")?.message.i18nKey).toBe(ProbeTextKeys.failed);
    expect(JSON.stringify(rows)).not.toContain(SECRET_IN_ERROR);
    expect(rowOf(rows, "explained")?.message.i18nKey).toBe("fixture.fail");
  });

  test("a SystemAdmin run includes system probes and the built-ins; the TenantAdmin still sees none", async () => {
    const tenantAdmin = userOfNewTenant();

    const rows = await checkedRows(colleagueOf(tenantAdmin, ["SystemAdmin"]));

    expect(rowOf(rows, "free-system")?.status).toBe("ok");
    expect(rows.find((row) => row.probe === "readiness:probe:database")?.status).toBe("ok");
    const tenantView = await latestRows(tenantAdmin);
    expect(rowOf(tenantView, "free-tenant")?.status).toBe("ok");
    expect(rowOf(tenantView, "free-system")).toBeUndefined();
    expect(hasBuiltInRows(tenantView)).toBe(false);
  });

  test("targets of one probe run at most PROBE_TARGET_CONCURRENCY at a time and all get a row", async () => {
    maxTargetsInFlight = 0;

    const rows = await checkedRows(userOfNewTenant());

    const targetRows = rows.filter((row) => row.probe === "probe-fixture:probe:many-targets");
    expect(targetRows.map((row) => row.status)).toEqual(Array(TARGET_COUNT).fill("ok"));
    expect(maxTargetsInFlight).toBe(PROBE_TARGET_CONCURRENCY);
  });

  test("a run shows up in summary, results and history; only failed rows link a fix", async () => {
    const admin = userOfNewTenant();

    const { runId } = await runChecks(admin);

    expect(await summary(admin)).toMatchObject({
      id: runId,
      runId,
      okCount: 1 + TARGET_COUNT,
      failedCount: 3,
      skippedCount: 1,
    });
    const rows = await rowsOfRun(admin, runId);
    const linked = rows.filter((row) => row.fixScreen === SYSTEM_CHECK_SCREEN_QN);
    expect(linked).toEqual(rows.filter((row) => row.status === "failed"));
    expect(rows.filter((row) => row.fixScreen !== undefined)).toEqual(linked);
    expect(linked).toHaveLength(3);
    // Without the user feature mounted the starter falls back to the user id.
    expect(await history(admin)).toMatchObject([
      { id: runId, triggeredByName: admin.id, outcome: "failed" },
    ]);
  });

  test("the summary has a row before the first run", async () => {
    const admin = userOfNewTenant();
    expect(await summary(admin)).toMatchObject({
      id: admin.tenantId,
      runId: null,
      okCount: 0,
      failedCount: 0,
      skippedCount: 0,
    });
  });
});

describe("starting a run", () => {
  test("only a SystemAdmin is offered the paid probes and may run them", async () => {
    const tenantAdmin = userOfNewTenant();
    const systemAdmin = colleagueOf(tenantAdmin, ["SystemAdmin"]);
    paidRuns = 0;

    expect((await summary(tenantAdmin))["hasPaidProbes"]).toBe(false);
    const refused = await stack.http.write(
      ReadinessWrites.runProbes,
      { includePaid: true },
      tenantAdmin,
    );
    await stack.drainJobs();
    expect(await outcomeOf(refused)).toBe("403 field_access_denied");
    expect(paidRuns).toBe(0);
    expect(await latestRows(tenantAdmin)).toEqual([]);

    expect((await summary(systemAdmin))["hasPaidProbes"]).toBe(true);
    await runChecks(systemAdmin, { includePaid: true });
    expect(rowOf(await latestRows(systemAdmin), "paid-tenant")?.status).toBe("ok");
    expect(paidRuns).toBe(1);
  });

  test("a second click during an active run returns the same run, a finished one does not block", async () => {
    const admin = userOfNewTenant();
    const click = () => stack.http.writeOk<StartedRun>(ReadinessWrites.runProbes, {}, admin);

    const first = await click();
    const second = await click();
    await stack.drainJobs();

    expect(first.isExisting).toBe(false);
    expect(second).toEqual({ runId: first.runId, isExisting: true });
    expect((await latestRows(admin)).length).toBeGreaterThan(0);

    const third = await runChecks(admin);
    expect(third.isExisting).toBe(false);
    expect(third.runId).not.toBe(first.runId);
  });

  test("runs beyond the hourly limit are rejected", async () => {
    const admin = userOfNewTenant();
    for (let run = 0; run < 10; run += 1) await runChecks(admin);

    const response = await stack.http.write(ReadinessWrites.runProbes, {}, admin);
    expect(response.status).toBe(429);
  });

  test("a member is denied", async () => {
    const member = userOfNewTenant(["Member"]);
    const response = await stack.http.write(ReadinessWrites.runProbes, {}, member);
    expect(await outcomeOf(response)).toBe("403 access_denied");
  });
});
