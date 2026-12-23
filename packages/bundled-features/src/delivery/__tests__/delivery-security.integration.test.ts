import { describe, expect, test } from "bun:test";
import { access, createRegistry, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { rolesOf, seedRows, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { DELIVERY_LOG_SCREEN_ID, DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable } from "../tables.ts";

const stack = setupTestStackForSuite(() => ({
  features: [createConfigFeature(), createTenantFeature(), createDeliveryFeature()],
}));

type LogRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly type: string;
  readonly status: string;
  readonly error: string | null;
};

type TestUser = ReturnType<typeof createTestUser>;

function queryLog(user: TestUser, payload: Record<string, unknown> = {}) {
  return stack.http.queryOk<{ rows: readonly LogRow[]; nextCursor: string | null }>(
    DeliveryQueries.log,
    payload,
    user,
  );
}

function attempt(tenantId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    tenantId,
    notificationType: "welcome",
    channel: "email",
    recipientAddress: null,
    status: "sent",
    ...overrides,
  };
}

async function seedAttempts(rows: ReturnType<typeof attempt>[]) {
  await seedRows(stack.db, deliveryAttemptsTable, rows);
}

describe("delivery access matrix", () => {
  test("delivery log handler and screen share access.admin", () => {
    const registry = createRegistry([
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
    ]);
    expect(rolesOf(registry.getQueryHandler(DeliveryQueries.log)?.access)).toEqual([
      ...access.admin,
    ]);
    const delivery = createDeliveryFeature();
    const screen = delivery.screens[DELIVERY_LOG_SCREEN_ID];
    if (screen && "access" in screen && screen.access && "roles" in screen.access) {
      expect(screen.access.roles).toEqual(access.admin);
    }
  });
});

describe("delivery log HTTP access", () => {
  test.each([
    ["TenantAdmin", 11, "TenantAdmin"],
    ["historic Admin", 12, "Admin"],
  ])("%s can query delivery log", async (_, id, role) => {
    const res = await queryLog(createTestUser({ id, roles: [role] }));
    expect(Array.isArray(res.rows)).toBe(true);
  });

  test("regular User gets 403", async () => {
    const user = createTestUser({ id: 13, roles: ["User"] });
    expect((await stack.http.query(DeliveryQueries.log, {}, user)).status).toBe(403);
  });
});

describe("delivery log tenant isolation", () => {
  // delivery runs in system-scope, so the handler must filter by tenantId —
  // otherwise a TenantAdmin reads every tenant's attempts (with decrypted PII).
  test("TenantAdmin only sees their own tenant's delivery attempts", async () => {
    const tenantA = testTenantId(1); // createTestUser default tenant
    const tenantB = testTenantId(2);
    await seedAttempts([attempt(tenantA), attempt(tenantB)]);

    const adminA = createTestUser({ id: 21, roles: ["TenantAdmin"], tenantId: tenantA });
    const res = await queryLog(adminA);

    expect(res.rows.length).toBeGreaterThan(0);
    expect(res.rows.every((r) => r.tenantId === tenantA)).toBe(true);
    expect(res.rows.some((r) => r.tenantId === tenantB)).toBe(false);
  });
});

describe("delivery log SystemAdmin cross-tenant scope", () => {
  // Platform waitlist confirmations are dispatched under SYSTEM_TENANT_ID
  // (anonymous submit). SystemAdmin must see those rows even when their
  // session tenant is a demo tenant; TenantAdmin must not.
  const WAITLIST_CONFIRMATION = "waitlist:notify:confirmation";

  test("SystemAdmin sees waitlist confirmation under SYSTEM_TENANT_ID and other tenants, with tenantId on each row", async () => {
    const demoTenant = testTenantId(51);
    const otherTenant = testTenantId(52);
    const confirmation = attempt(SYSTEM_TENANT_ID, { notificationType: WAITLIST_CONFIRMATION });
    const failedConfirmation = attempt(SYSTEM_TENANT_ID, {
      notificationType: WAITLIST_CONFIRMATION,
      status: "failed",
      error: "smtp down",
    });
    const demoActivation = attempt(demoTenant, {
      notificationType: "auth-email-password:signup-activation",
    });
    const foreign = attempt(otherTenant);
    await seedAttempts([confirmation, failedConfirmation, demoActivation, foreign]);

    // Session on demo tenant — mirrors SystemAdmin browsing a tenant panel.
    const systemAdmin = createTestUser({ id: 51, roles: ["SystemAdmin"], tenantId: demoTenant });
    const res = await queryLog(systemAdmin, { limit: 100 });

    const byId = new Map(res.rows.map((r) => [r.id, r]));
    expect(byId.get(confirmation.id)).toMatchObject({
      tenantId: SYSTEM_TENANT_ID,
      type: WAITLIST_CONFIRMATION,
    });
    expect(byId.get(demoActivation.id)?.tenantId).toBe(demoTenant);
    expect(byId.get(foreign.id)?.tenantId).toBe(otherTenant);
    // Failure path: confirmation delivery errors must surface in the log so
    // SystemAdmin can diagnose SMTP/channel outages (status=failed).
    expect(byId.get(failedConfirmation.id)).toMatchObject({
      tenantId: SYSTEM_TENANT_ID,
      type: WAITLIST_CONFIRMATION,
      status: "failed",
    });
    expect(res.rows.every((r) => typeof r.tenantId === "string" && r.tenantId.length > 0)).toBe(
      true,
    );
  });

  test("SystemAdmin cursor-paginates the unfiltered cross-tenant result set, seeing every row exactly once", async () => {
    const pagingTenant = testTenantId(53);
    // Unique type per row to sort on: createdAt ties within one insert, and the cursor
    // WHERE excludes equal sort values (see log.query.ts), silently dropping rows.
    const seededRows = Array.from({ length: 7 }, (_, i) =>
      attempt(i % 2 === 0 ? SYSTEM_TENANT_ID : pagingTenant, {
        notificationType: `paging-test:${i}`,
      }),
    );
    await seedAttempts(seededRows);
    const systemAdmin = createTestUser({ id: 52, roles: ["SystemAdmin"], tenantId: pagingTenant });

    const seenCounts = new Map<string, number>();
    let cursor: string | undefined;
    let pageCount = 0;
    do {
      const page = await queryLog(systemAdmin, {
        limit: 3,
        sort: "type",
        sortDirection: "asc",
        cursor,
      });
      for (const row of page.rows) {
        seenCounts.set(row.id, (seenCounts.get(row.id) ?? 0) + 1);
      }
      cursor = page.nextCursor ?? undefined;
      pageCount += 1;
      expect(pageCount).toBeLessThan(50);
    } while (cursor);

    expect(pageCount).toBeGreaterThan(1);
    for (const row of seededRows) {
      expect(seenCounts.get(row.id)).toBe(1);
    }
    expect([...seenCounts.values()].every((count) => count === 1)).toBe(true);
  });

  test("SystemAdmin with no demo-tenant session (session tenantId is SYSTEM_TENANT_ID itself) still sees cross-tenant rows", async () => {
    const otherTenant = testTenantId(54);
    const systemScoped = attempt(SYSTEM_TENANT_ID, {
      notificationType: "no-session-tenant-test:system",
    });
    const foreign = attempt(otherTenant, { notificationType: "no-session-tenant-test:other" });
    await seedAttempts([systemScoped, foreign]);

    // A platform-level caller (e.g. an API key) has no demo tenant on its session at all.
    const systemAdmin = createTestUser({
      id: 53,
      roles: ["SystemAdmin"],
      tenantId: SYSTEM_TENANT_ID,
    });
    const res = await queryLog(systemAdmin, { limit: 100 });

    const byId = new Map(res.rows.map((r) => [r.id, r]));
    expect(byId.get(systemScoped.id)?.tenantId).toBe(SYSTEM_TENANT_ID);
    expect(byId.get(foreign.id)?.tenantId).toBe(otherTenant);
  });

  test("TenantAdmin cannot read SYSTEM_TENANT_ID or foreign-tenant delivery attempts", async () => {
    const demoTenant = testTenantId(61);
    const otherTenant = testTenantId(62);
    await seedAttempts([
      attempt(SYSTEM_TENANT_ID, { notificationType: WAITLIST_CONFIRMATION }),
      attempt(otherTenant),
      attempt(demoTenant),
    ]);

    const tenantAdmin = createTestUser({ id: 61, roles: ["TenantAdmin"], tenantId: demoTenant });
    const res = await queryLog(tenantAdmin);

    expect(res.rows.length).toBeGreaterThan(0);
    expect(res.rows.every((r) => r.tenantId === demoTenant)).toBe(true);
    expect(res.rows.some((r) => r.tenantId === SYSTEM_TENANT_ID)).toBe(false);
    expect(res.rows.some((r) => r.tenantId === otherTenant)).toBe(false);
  });

  test("tenant User cannot query delivery log (negative authz)", async () => {
    const demoTenant = testTenantId(71);
    const user = createTestUser({ id: 71, roles: ["User"], tenantId: demoTenant });
    expect((await stack.http.query(DeliveryQueries.log, {}, user)).status).toBe(403);
  });
});

describe("delivery preferences tenant isolation", () => {
  // A userId is not tenant-unique — the same person can be a member of
  // several tenants (tenant:write:add-member takes {userId, tenantId}).
  // delivery runs in system-scope, so the preferences query handler must
  // filter by tenantId too — otherwise setting a preference in tenant A
  // leaks into (or gets read from) tenant B for the same userId.
  test("user only sees their own tenant's preference for a shared userId", async () => {
    const sharedMember = (tenant: number) =>
      createTestUser({ id: 41, roles: ["User"], tenantId: testTenantId(tenant) });
    const userInTenantA = sharedMember(31);
    const userInTenantB = sharedMember(32);
    expect(userInTenantA.id).toBe(userInTenantB.id);

    const optOut = (channel: string, user: TestUser) =>
      stack.http.writeOk(
        DeliveryHandlers.setPreference,
        { notificationType: "welcome", channel, enabled: false },
        user,
      );
    await optOut("email", userInTenantA);
    await optOut("push", userInTenantB);

    const channelsFor = async (user: TestUser) =>
      (
        await stack.http.queryOk<{ rows: readonly { channel: string }[] }>(
          DeliveryQueries.preferences,
          {},
          user,
        )
      ).rows.map((r) => r.channel);
    const channelsA = await channelsFor(userInTenantA);
    expect(channelsA.length).toBeGreaterThan(0);
    expect(channelsA.every((c) => c === "email")).toBe(true);

    const channelsB = await channelsFor(userInTenantB);
    expect(channelsB.length).toBeGreaterThan(0);
    expect(channelsB.every((c) => c === "push")).toBe(true);
  });
});
