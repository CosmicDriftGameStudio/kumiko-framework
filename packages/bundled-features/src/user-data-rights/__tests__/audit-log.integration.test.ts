// my-audit-log + invalid-attempt-audit + list-download-attempts.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetTestTables,
  seedRows,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
  tenantComplianceProfileTable,
} from "../../compliance-profiles/index.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/index.ts";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import { listDownloadAttemptsQuery } from "../handlers/list-download-attempts.query.ts";
import { myAuditLogQuery } from "../handlers/my-audit-log.query.ts";
import { downloadAttemptEntity, downloadAttemptsTable } from "../schema/download-attempt.ts";

const MY_AUDIT = "user-data-rights:query:my-audit-log";
const LIST_ATTEMPTS = "user-data-rights:query:list-download-attempts";

let stack: TestStack;

const tenantA = testTenantId(1);
const alice = createTestUser({ id: 42, tenantId: tenantA, roles: ["Member"] });
const bob = createTestUser({ id: 43, tenantId: tenantA, roles: ["Member"] });
const admin = createTestUser({ id: 1, tenantId: tenantA, roles: ["Admin"] });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createUserFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createUserDataRightsFeature(),
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, downloadAttemptEntity);
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  eventVersionByTenant.clear();
  await resetTestTables(stack.db, [
    userTable,
    tenantComplianceProfileTable,
    downloadAttemptsTable,
    tenantMembershipsTable,
    eventsTable,
  ]);
});

async function seedMembership(userId: string, tenantId: string): Promise<void> {
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    tenantId,
    userId,
    roles: '["Member"]',
  });
}

async function seedUser(u: typeof alice, email: string): Promise<void> {
  await seedRowViaEventStore(stack.db, userTable, {
    id: u.id,
    email,
    passwordHash: "h",
    displayName: email,
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status: USER_STATUS.Active,
  });
}

const eventVersionByTenant = new Map<string, number>();
async function seedEvent(
  createdBy: string,
  tenantId: string,
  type: string,
  payload: Record<string, unknown>,
  aggregateId = "00000000-0000-4000-8000-00000000aaaa",
): Promise<void> {
  const expectedVersion = eventVersionByTenant.get(tenantId) ?? 0;
  await append(stack.db, {
    tenantId,
    aggregateType: "test-aggregate",
    aggregateId,
    expectedVersion,
    type,
    payload,
    metadata: { userId: createdBy },
  });
  eventVersionByTenant.set(tenantId, expectedVersion + 1);
}

describe("my-audit-log", () => {
  test("user sees only their own events (cross-user isolation)", async () => {
    await seedMembership(alice.id, tenantA);
    await seedMembership(bob.id, tenantA);
    await seedEvent(alice.id, tenantA, "user.requested-deletion", { foo: "alice" });
    await seedEvent(bob.id, tenantA, "user.requested-deletion", { foo: "bob" });

    const aliceLog = await stack.http.queryOk<{ rows: Array<{ payload: unknown }> }>(
      MY_AUDIT,
      {},
      alice,
    );
    const bobLog = await stack.http.queryOk<{ rows: Array<{ payload: unknown }> }>(
      MY_AUDIT,
      {},
      bob,
    );
    expect(aliceLog.rows.length).toBe(1);
    expect(bobLog.rows.length).toBe(1);
    // Checking the payloads confirms cross-user filtering: alice sees only
    // her payload, and bob sees only his.
    const aliceRow = aliceLog.rows[0];
    const bobRow = bobLog.rows[0];
    if (!aliceRow || !bobRow) throw new Error("expected audit rows");
    expect((aliceRow.payload as { foo: string }).foo).toBe("alice");
    expect((bobRow.payload as { foo: string }).foo).toBe("bob");
  });

  test("Account-wide view: User sees events from other tenants (GDPR Art. 15)", async () => {
    const tenantB = testTenantId(2);
    await seedMembership(alice.id, tenantA);
    await seedMembership(alice.id, tenantB);
    await seedEvent(alice.id, tenantA, "user.x", { from: "tenantA" });
    await seedEvent(alice.id, tenantB, "user.y", { from: "tenantB" });

    const log = await stack.http.queryOk<{
      rows: Array<{ payload: { from: string } }>;
    }>(MY_AUDIT, {}, alice);

    expect(log.rows.length).toBe(2);
    const fromTenants = log.rows.map((r) => r.payload.from).sort();
    expect(fromTenants).toEqual(["tenantA", "tenantB"]);
  });

  test("a tenant the user is no longer a member of shows only type and time, no payload", async () => {
    const formerTenant = testTenantId(2);
    await seedMembership(alice.id, tenantA);
    await seedEvent(alice.id, tenantA, "user.x", { from: "tenantA" });
    await seedEvent(alice.id, formerTenant, "user.y", { secret: "former-tenant-data" });

    const log = await stack.http.queryOk<{
      rows: Array<{ type: string; createdAt: unknown; payload: { from: string } | null }>;
    }>(MY_AUDIT, {}, alice);

    expect(log.rows.length).toBe(2);
    const active = log.rows.find((r) => r.type === "user.x");
    const former = log.rows.find((r) => r.type === "user.y");
    expect(active?.payload).toEqual({ from: "tenantA" });
    expect(former?.payload).toBeNull();
    expect(former?.createdAt).toBeDefined();
    expect(JSON.stringify(log)).not.toContain("former-tenant-data");
  });

  test("a membership removed after the event hides that tenant's payload, an active one shows it", async () => {
    const otherTenant = testTenantId(2);
    await seedMembership(alice.id, tenantA);
    await seedMembership(alice.id, otherTenant);
    await seedEvent(alice.id, tenantA, "user.x", { from: "tenantA" });
    await seedEvent(alice.id, otherTenant, "user.y", { secret: "other-tenant-data" });

    type Log = { rows: Array<{ type: string; payload: unknown }> };
    const before = await stack.http.queryOk<Log>(MY_AUDIT, {}, alice);
    expect(before.rows.find((r) => r.type === "user.y")?.payload).toEqual({
      secret: "other-tenant-data",
    });

    await deleteMembershipViaEventStore(stack.db, { userId: alice.id, tenantId: otherTenant });

    const after = await stack.http.queryOk<Log>(MY_AUDIT, {}, alice);
    expect(after.rows.find((r) => r.type === "user.x")?.payload).toEqual({ from: "tenantA" });
    expect(after.rows.find((r) => r.type === "user.y")?.payload).toBeNull();
    expect(JSON.stringify(after)).not.toContain("other-tenant-data");
  });

  test("an event of the user's own tenant-agnostic account keeps its payload", async () => {
    await seedMembership(alice.id, tenantA);
    await seedEvent(
      alice.id,
      SYSTEM_TENANT_ID,
      "user.profile-updated",
      { displayName: "Alice" },
      alice.id,
    );

    const log = await stack.http.queryOk<{
      rows: Array<{ aggregateId: string | null; version: number | null; payload: unknown }>;
    }>(MY_AUDIT, {}, alice);

    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]?.payload).toEqual({ displayName: "Alice" });
    expect(log.rows[0]?.aggregateId).not.toBeNull();
    expect(log.rows[0]?.version).toBe(1);
  });

  test("a system-tenant aggregate of another account stays masked, even if the caller changed it", async () => {
    await seedMembership(alice.id, tenantA);
    await seedEvent(
      alice.id,
      SYSTEM_TENANT_ID,
      "user.profile-updated",
      { displayName: "Bob secret" },
      bob.id,
    );

    const log = await stack.http.queryOk<{
      rows: Array<{ aggregateId: string | null; version: number | null; payload: unknown }>;
    }>(MY_AUDIT, {}, alice);

    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]?.payload).toBeNull();
    expect(log.rows[0]?.aggregateId).toBeNull();
    expect(JSON.stringify(log)).not.toContain("Bob secret");
  });

  test("filter by eventType + payload is included", async () => {
    await seedEvent(alice.id, tenantA, "user.requested-deletion", { gracePeriodEnd: "2026-06-01" });
    await seedEvent(alice.id, tenantA, "user.lifted-restriction", {});

    const filtered = await stack.http.queryOk<{ rows: Array<{ type: string }> }>(
      MY_AUDIT,
      { eventType: "user.requested-deletion" },
      alice,
    );
    expect(filtered.rows.length).toBe(1);
    expect(filtered.rows[0]?.type).toBe("user.requested-deletion");
  });
});

describe("my-audit-log without an ambient Temporal global", () => {
  test("from/to filter works without deleting globalThis.Temporal for handler-internal state", async () => {
    // Seed with Temporal intact — only the handler call runs ambient-free,
    // mirroring the audit feature's regression test (going through
    // full HTTP dispatch would also break buildHandlerContext's unrelated
    // ctx.tz setup, which isn't what this pins down).
    await seedEvent(alice.id, tenantA, "user.x", { from: "range-test" });

    const savedGlobal = (globalThis as { Temporal?: unknown }).Temporal;
    delete (globalThis as { Temporal?: unknown }).Temporal;
    try {
      const res = await myAuditLogQuery.handler(
        {
          payload: { limit: 50, from: "2020-01-01T00:00:00Z", to: "2030-01-01T00:00:00Z" },
          user: alice,
        } as Parameters<typeof myAuditLogQuery.handler>[0],
        { db: { unsafeRawAllTenants: () => stack.db } } as unknown as Parameters<
          typeof myAuditLogQuery.handler
        >[1],
      );
      expect(res.rows.length).toBeGreaterThanOrEqual(1);
    } finally {
      if (savedGlobal === undefined) delete (globalThis as { Temporal?: unknown }).Temporal;
      else (globalThis as { Temporal?: unknown }).Temporal = savedGlobal;
    }
  });
});

describe("list-download-attempts without an ambient Temporal global", () => {
  test("from/to filter works without relying on globalThis.Temporal", async () => {
    const T = await import("@cosmicdrift/kumiko-framework/time");
    const now = T.getTemporal().Now.instant();
    await seedRows(
      stack.db,
      downloadAttemptsTable,
      [
        {
          id: "33333333-3333-4333-8333-333333333333",
          tenantId: tenantA,
          result: "notFound",
          via: "token",
          tokenHash: "abc",
          jobId: null,
          attemptedByUserId: null,
          ip: "1.2.3.4",
          userAgent: "test",
          attemptedAt: now,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const savedGlobal = (globalThis as { Temporal?: unknown }).Temporal;
    delete (globalThis as { Temporal?: unknown }).Temporal;
    try {
      const res = await listDownloadAttemptsQuery.handler(
        {
          payload: { limit: 50, from: "2020-01-01T00:00:00Z", to: "2030-01-01T00:00:00Z" },
          user: admin,
        } as Parameters<typeof listDownloadAttemptsQuery.handler>[0],
        { db: stack.db } as unknown as Parameters<typeof listDownloadAttemptsQuery.handler>[1],
      );
      expect(res.rows.length).toBeGreaterThanOrEqual(1);
    } finally {
      if (savedGlobal === undefined) delete (globalThis as { Temporal?: unknown }).Temporal;
      else (globalThis as { Temporal?: unknown }).Temporal = savedGlobal;
    }
  });
});

describe("download-attempt retention protects against disk bombs during brute force", () => {
  test("Entity default is 90d hardDelete (no unbounded growth)", () => {
    expect(downloadAttemptEntity.retention).toBeDefined();
    expect(downloadAttemptEntity.retention?.keepFor).toBe("90d");
    expect(downloadAttemptEntity.retention?.strategy).toBe("hardDelete");
    expect(downloadAttemptEntity.retention?.reference).toBe("attemptedAt");
  });
});

describe("list-download-attempts (DPO operator-query)", () => {
  test("TenantAdmins and Admins can query; Members cannot", async () => {
    await seedUser(alice, "alice@example.com");
    // Admin allowed
    const ok = await stack.http.queryOk<{ rows: unknown[] }>(LIST_ATTEMPTS, {}, admin);
    expect(Array.isArray(ok.rows)).toBe(true);
    const tenantAdminOnly = createTestUser({ id: 44, tenantId: tenantA, roles: ["TenantAdmin"] });
    const byTenantAdmin = await stack.http.queryOk<{ rows: unknown[] }>(
      LIST_ATTEMPTS,
      {},
      tenantAdminOnly,
    );
    expect(Array.isArray(byTenantAdmin.rows)).toBe(true);
    // Member blocked
    const res = await stack.http.query(LIST_ATTEMPTS, {}, alice);
    expect([401, 403]).toContain(res.status);
  });

  test("filter result=notFound", async () => {
    // Direct-INSERT in attempts (simuliert was die download-handler schreiben).
    const T = await import("@cosmicdrift/kumiko-framework/time");
    const now = T.getTemporal().Now.instant();
    await seedRows(
      stack.db,
      downloadAttemptsTable,
      [
        {
          id: "11111111-1111-4111-8111-111111111111",
          tenantId: tenantA,
          result: "notFound",
          via: "token",
          tokenHash: "abc",
          jobId: null,
          attemptedByUserId: null,
          ip: "1.2.3.4",
          userAgent: "test",
          attemptedAt: now,
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          tenantId: tenantA,
          result: "expired",
          via: "token",
          tokenHash: "def",
          jobId: null,
          attemptedByUserId: null,
          ip: "1.2.3.4",
          userAgent: "test",
          attemptedAt: now,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const filtered = await stack.http.queryOk<{ rows: Array<{ result: string }> }>(
      LIST_ATTEMPTS,
      { result: "notFound" },
      admin,
    );
    expect(filtered.rows.length).toBe(1);
    expect(filtered.rows[0]?.result).toBe("notFound");
  });
});
