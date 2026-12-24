import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { addDurationSpec, COMPLIANCE_PROFILES } from "@cosmicdrift/kumiko-framework/compliance";
import { fetchOne, selectMany, transaction, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { EXT_TENANT_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { outcomeOf, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { restoreFetch, routeFetchToStack } from "../../shared/__tests__/fetch-test-utils.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { lockInactivityCycle } from "../state-store.ts";
import { tenantInactivityStateTable } from "../state-table.ts";
import { keepAccount } from "../static-keep-account.ts";
import {
  DUE,
  daysBefore,
  FIRST_WARNING_AT,
  inactivitySuite,
  KEEP_URL,
  monthsAfter,
  RULE,
  SECOND_WARNING_AT,
  START,
  TENANT,
} from "./inactivity-stage.ts";

// The cleanup job compares against the database clock, so its rows must be old in real time.
const LONG_AGO = Temporal.Instant.from("2020-01-01T00:00:00Z");
const TWO_DAYS_IN = START.add({ hours: 48 });

/** Runs once, while the job is busy asking the activity sources. */
let duringNextProbe: (() => Promise<void>) | undefined;

const app = inactivitySuite({
  rule: RULE,
  keepAccountUrl: KEEP_URL,
  keepAccountTokenSecret: "k".repeat(40),
  appName: "Acme",
  activitySources: [
    async () => {
      const action = duringNextProbe;
      duringNextProbe = undefined;
      await action?.();
      return null;
    },
  ],
});

beforeEach(async () => {
  duringNextProbe = undefined;
  await app.addTenant();
});

async function warnOnce(): Promise<void> {
  await app.checkTenants();
  await app.checkTenantsAt(FIRST_WARNING_AT);
  expect(app.sent).toHaveLength(1);
}

test("warns once at due-30 and due-7, files the deletion request at the due date", async () => {
  await app.checkTenants();
  await app.checkTenantsAt(daysBefore(FIRST_WARNING_AT, 1));
  expect(app.sent).toHaveLength(0);

  await app.checkTenantsAt(FIRST_WARNING_AT);
  await app.checkTenants();
  expect(app.sent).toHaveLength(1);
  expect(app.sent[0]?.subject).toBe(
    "Acme: Deletion request for your account Acme Corp on 2031-01-15",
  );

  await app.checkTenantsAt(daysBefore(SECOND_WARNING_AT, 1));
  expect(app.sent).toHaveLength(1);
  await app.checkTenantsAt(SECOND_WARNING_AT);
  expect(app.sent).toHaveLength(2);

  await app.checkTenantsAt(DUE);
  expect(await app.statusOf()).toBe("destroyRequested");
  const wait = COMPLIANCE_PROFILES["eu-dsgvo"].tenantDestroyGracePeriod;
  const tenant = await fetchOne<Record<string, unknown>>(app.stack.db, tenantTable, { id: TENANT });
  expect(String(tenant?.["gracePeriodEnd"])).toBe(addDurationSpec(DUE, wait).toString());
});

describe("activity after the first warning", () => {
  beforeEach(warnOnce);

  async function expectNoFurtherSteps(): Promise<void> {
    await app.checkTenantsAt(SECOND_WARNING_AT);
    await app.checkTenantsAt(DUE);
    expect(app.sent).toHaveLength(1);
    expect(await app.statusOf()).toBe("active");
  }

  test("a real login restarts the period", async () => {
    const loginAt = FIRST_WARNING_AT.add({ hours: 5 });
    app.clock.set(loginAt);
    await app.loginOwner();

    expect(await app.outlook()).toMatchObject({
      nextStep: "warning",
      warningsSent: 0,
      nextStepAt: daysBefore(monthsAfter(loginAt, 12), 30).toString(),
    });
    await expectNoFurtherSteps();
  });

  test("redeeming the mail link restarts the period and kills older links", async () => {
    const token = app.tokenInMail(0);
    app.clock.set(FIRST_WARNING_AT.add({ hours: 2 }));
    expect(await outcomeOf(await app.keepAccount(token))).toBe("200");

    await expectNoFurtherSteps();
    expect(await outcomeOf(await app.keepAccount(token))).toBe("422 invalid_or_expired_token");
  });

  test("a garbage token is rejected like an expired one", async () => {
    const refusal = await outcomeOf(await app.keepAccount("not-a-token"));
    expect(refusal).toBe("422 invalid_or_expired_token");
  });

  describe("through the static page's client", () => {
    beforeEach(() => routeFetchToStack(app.stack));
    afterEach(restoreFetch);

    test("the mailed link works once; a replay and a garbage token fail", async () => {
      const token = app.tokenInMail(0);
      expect(await keepAccount(token)).toEqual({ kind: "success", data: undefined });
      expect((await keepAccount(token)).kind).toBe("failure");
      expect((await keepAccount("not-a-token")).kind).toBe("failure");
    });
  });

  describe("a keep link redeemed while the job is busy", () => {
    const redeemDuringNextProbe = () => {
      const token = app.tokenInMail(0);
      duringNextProbe = async () => {
        expect((await app.keepAccount(token)).status).toBe(200);
      };
    };

    test("is not overwritten by the job's warning", async () => {
      redeemDuringNextProbe();
      await app.checkTenantsAt(SECOND_WARNING_AT);
      expect((await app.outlook())["warningsSent"]).toBe(0);
    });

    test("does not end in a deletion request", async () => {
      redeemDuringNextProbe();
      await app.checkTenantsAt(DUE);
      expect(await app.statusOf()).toBe("active");
      expect((await app.outlook())["warningsSent"]).toBe(0);
    });

    test("is not overtaken by a request that checked the cycle before the redemption committed", async () => {
      await app.checkTenantsAt(SECOND_WARNING_AT);
      expect(app.sent).toHaveLength(2);
      // Stands in for a redemption that holds the lock and has rotated the cycle but not committed yet.
      duringNextProbe = async () => {
        const lockTaken = Promise.withResolvers<void>();
        void transaction(app.stack.db, async (tx) => {
          await lockInactivityCycle(tx, TENANT);
          const rotated = { cycleId: crypto.randomUUID(), warningsSent: 0 };
          await updateMany(tx, tenantInactivityStateTable, rotated, { tenantId: TENANT });
          lockTaken.resolve();
          await new Promise((resolve) => setTimeout(resolve, 300));
        });
        await lockTaken.promise;
      };
      await app.checkTenantsAt(DUE);
      expect(await app.statusOf()).toBe("active");
    });
  });
});

describe("the stored state", () => {
  test("a second run on the same day changes nothing", async () => {
    for (const instant of [START, FIRST_WARNING_AT]) {
      await app.checkTenantsAt(instant);
      const before = await app.storedStates();
      expect(before).toHaveLength(1);
      await app.checkTenants();
      expect(JSON.stringify(await app.storedStates())).toBe(JSON.stringify(before));
    }
  });

  test("session cleanup does not move lastActivityAt or the due date", async () => {
    app.clock.set(TWO_DAYS_IN);
    await app.loginOwner();
    await app.checkTenants();
    const before = await app.outlook();
    expect(before["lastActivityAt"]).toBe(TWO_DAYS_IN.toString());

    const { db } = app.stack;
    const sessionsOfTenant = { tenantId: TENANT };
    const ended = { expiresAt: LONG_AGO, revokedAt: LONG_AGO };
    await updateMany(db, userSessionTable, ended, sessionsOfTenant);
    await runJob(app.stack, "sessions:job:cleanup", { olderThanDays: 0 });
    expect(await selectMany(db, userSessionTable, sessionsOfTenant)).toEqual([]);

    await app.checkTenantsAt(TWO_DAYS_IN.add({ hours: 24 }));
    expect(await app.outlook()).toEqual(before);
  });

  test("is erased with the tenant data", () => {
    const erased = app.stack.registry.getExtensionUsages(EXT_TENANT_DATA);
    expect(erased.map(({ entityName }) => entityName)).toContain("tenant-inactivity-state");
  });

  test("authenticated requests never write it; only the job does", async () => {
    const token = await app.loginOwner();
    for (let request = 0; request < 25; request++) {
      expect((await app.outlookWithToken(token)).status).toBe(200);
    }
    expect(await app.storedStates()).toHaveLength(0);
    await app.checkTenants();
    expect(await app.storedStates()).toHaveLength(1);
  });
});

test("a tenant owner sees only the own tenant, a SystemAdmin any tenant", async () => {
  const otherTenant = testTenantId(7);
  await app.addTenant(otherTenant, {});
  await app.checkTenants();
  app.clock.set(TWO_DAYS_IN);
  const token = await app.loginOwner();
  await app.checkTenants();

  const own = await app.outlookWithToken(token);
  expect(own.status).toBe(200);
  expect(await own.json()).toMatchObject({ data: { lastActivityAt: TWO_DAYS_IN.toString() } });

  const foreign = await app.outlookWithToken(token, { tenantIdOverride: otherTenant });
  expect(foreign.status).toBe(403);
  expect(await foreign.text()).not.toContain("lastActivityAt");

  expect((await app.outlook())["lastActivityAt"]).toBe(TWO_DAYS_IN.toString());
  expect((await app.outlook(otherTenant))["lastActivityAt"]).toBeNull();
});
