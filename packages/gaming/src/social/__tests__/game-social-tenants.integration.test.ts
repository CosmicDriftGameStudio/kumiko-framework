import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { DecideOutcome, OwnReport, ReportOutcome, ReportPage } from "../reports.ts";
import { type Call, gameFeature, social } from "./social-game.ts";

const DAY_SECONDS = 86_400;
const clock = createManualClock(getTemporal().Instant.from("2026-03-04T12:00:00Z"));
const tenantId = testTenantId(1900);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [social.feature, gameFeature],
    extraContext: { clock },
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [tenantId] },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

const userIn = (tenant: typeof tenantId, id: number) =>
  createTestUser({ id, roles: ["User"], tenantId: tenant });

async function call<Value>(request: Call, as: ReturnType<typeof userIn>): Promise<Value> {
  const data = await stack.http.writeOk<{ readonly value: Value }>(
    "test-social:write:call",
    { call: request },
    as,
  );
  return data.value;
}

describe("game social: tenants", () => {
  test("a report in the system tenant does not exist for another tenant", async () => {
    const [systemReporter, systemStaff] = [
      userIn(SYSTEM_TENANT_ID, 1),
      userIn(SYSTEM_TENANT_ID, 99),
    ];
    const [reporter, staff] = [userIn(tenantId, 1), userIn(tenantId, 99)];
    const reported = userIn(tenantId, 2);
    const report = (as: ReturnType<typeof userIn>, subjectId: string) =>
      call<ReportOutcome>({ kind: "report", userId: reported.id, reason: "insult", subjectId }, as);
    for (const subjectId of ["a", "b", "c"]) await report(systemReporter, subjectId);

    expect((await call<ReportPage>({ kind: "openReports" }, staff)).reports).toEqual([]);
    const about: Call = { kind: "reportsAbout", userId: reported.id };
    expect((await call<ReportPage>(about, staff)).reports).toEqual([]);
    expect((await call<ReportPage>({ kind: "ownReports" }, reporter)).reports).toEqual([]);
    // Neither a duplicate nor part of the daily limit here.
    expect(await report(reporter, "a")).toEqual({ kind: "reported" });

    const [first] = (await call<ReportPage>({ kind: "openReports" }, systemStaff)).reports;
    const decision: Call = { kind: "decide", id: first?.id ?? "", verdict: "violation" };
    expect(await call<DecideOutcome>(decision, staff)).toEqual({ kind: "not-found" });
    expect(await call<DecideOutcome>(decision, systemStaff)).toMatchObject({ kind: "decided" });

    clock.advance({ seconds: 11 * DAY_SECONDS });
    await runJob(stack, "game-social:job:prune-reports");
    const kept = await call<{ reports: OwnReport[] }>({ kind: "ownReports" }, systemReporter);
    // The job also runs for the system tenant, which forgets its own decided report.
    expect(kept.reports).toHaveLength(2);
  });
});
