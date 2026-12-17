// Tests for the seedAdmin convenience API from auth-email-password/testing.
//
// Scope: seedAdmin orchestrates seedTenant × N + seedUserWithPassword +
// seedTenantMembership × N. The individual helpers have their own tests
// (tenant/seed-testing, user/seed-testing). These tests cover only what
// SEEDADMIN itself guarantees:
//   1. The order is correct — tenants before the user before memberships.
//   2. The password is hashed with argon2 and is valid via verifyPassword(plain, hash).
//   3. Re-running is idempotent (for persistent-DB mode in the dev server).
//   4. Roles are assigned correctly per tenant (different role lists per
//      membership).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable, type StoredEvent } from "@cosmicdrift/kumiko-framework/event-store";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { verifyPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { seedAdmin } from "../testing.ts";

let stack: TestStack;

const TENANT_DEV: TenantId = "00000000-0000-4000-8000-000000000d11" as TenantId;
const TENANT_BETA: TenantId = "00000000-0000-4000-8000-000000000be1" as TenantId;

beforeAll(async () => {
  const resolver = createConfigResolver();
  stack = await setupTestStack({
    features: [createConfigFeature(), createUserFeature(), createTenantFeature()],
    extraContext: { configResolver: resolver },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [tenantMembershipsTable, tenantTable, userTable, eventsTable]);
});

describe("seedAdmin", () => {
  test("stores the locale on the user row, with and without a password", async () => {
    const memberships = [
      { tenantId: TENANT_DEV, tenantKey: "dev", tenantName: "Dev", roles: ["Admin"] },
    ];
    await seedAdmin(stack.db, {
      email: "mit-passwort@example.com",
      password: "secret-pw",
      displayName: "Mit",
      locale: "de",
      memberships,
    });
    await seedAdmin(stack.db, {
      email: "ohne-passwort@example.com",
      displayName: "Ohne",
      locale: "fr",
      memberships,
    });

    const [withPassword] = await selectMany(stack.db, userTable, {
      email: "mit-passwort@example.com",
    });
    const [withoutPassword] = await selectMany(stack.db, userTable, {
      email: "ohne-passwort@example.com",
    });
    expect(withPassword?.["locale"]).toBe("de");
    expect(withoutPassword?.["locale"]).toBe("fr");
  });

  test("creates tenants, a user with a hashed password, and memberships — the login roundtrip works", async () => {
    const { id: userId } = await seedAdmin(stack.db, {
      email: "admin@example.com",
      password: "secret-pw",
      displayName: "Admin",
      memberships: [
        {
          tenantId: TENANT_DEV,
          tenantKey: "dev",
          tenantName: "Dev",
          roles: ["Admin"],
        },
        {
          tenantId: TENANT_BETA,
          tenantKey: "beta",
          tenantName: "Beta",
          roles: ["User"],
        },
      ],
    });

    // Tenants angelegt
    const tenants = await selectMany(stack.db, tenantTable);
    expect(tenants.map((t) => t["id"]).sort()).toEqual([TENANT_DEV, TENANT_BETA].sort());

    // User created with a hash (NOT the plain password)
    const [user] = await selectMany(stack.db, userTable, { email: "admin@example.com" });
    expect(user?.["id"]).toBe(userId);
    expect(user?.["passwordHash"]).not.toBe("secret-pw");
    expect(user?.["passwordHash"]).toMatch(/^\$argon2/);

    // verifyPassword(hash, plain) — the login path would succeed.
    const valid = await verifyPassword(user?.["passwordHash"] as string, "secret-pw");
    expect(valid).toBe(true);
    const invalid = await verifyPassword(user?.["passwordHash"] as string, "wrong-pw");
    expect(invalid).toBe(false);

    // Memberships per tenant with different roles
    const devMembership = await selectMany(stack.db, tenantMembershipsTable, {
      userId: userId,
      tenantId: TENANT_DEV,
    });
    expect(devMembership[0]?.["roles"]).toBe(JSON.stringify(["Admin"]));

    const betaMembership = await selectMany(stack.db, tenantMembershipsTable, {
      userId: userId,
      tenantId: TENANT_BETA,
    });
    expect(betaMembership[0]?.["roles"]).toBe(JSON.stringify(["User"]));
  });

  test("emailVerified: true is passed through to seedUserWithPassword", async () => {
    await seedAdmin(stack.db, {
      email: "verified@example.com",
      password: "secret-pw",
      displayName: "Verified Admin",
      emailVerified: true,
      memberships: [
        { tenantId: TENANT_DEV, tenantKey: "dev", tenantName: "Dev", roles: ["Admin"] },
      ],
    });
    const [user] = await selectMany(stack.db, userTable, { email: "verified@example.com" });
    expect(user?.["emailVerified"]).toBe(true);
  });

  test("emailVerified: without the flag, the user remains unverified (default)", async () => {
    await seedAdmin(stack.db, {
      email: "unverified@example.com",
      password: "secret-pw",
      displayName: "Unverified Admin",
      memberships: [
        { tenantId: TENANT_DEV, tenantKey: "dev", tenantName: "Dev", roles: ["Admin"] },
      ],
    });
    const [user] = await selectMany(stack.db, userTable, { email: "unverified@example.com" });
    expect(user?.["emailVerified"]).toBe(false);
  });

  test("idempotent: the second call is a no-op (no crash, state remains unchanged)", async () => {
    // Erstaufruf
    const { id: userId1 } = await seedAdmin(stack.db, {
      email: "admin@example.com",
      password: "pw1",
      displayName: "Admin",
      memberships: [
        { tenantId: TENANT_DEV, tenantKey: "dev", tenantName: "Dev", roles: ["Admin"] },
      ],
    });
    // Second call — same email, different password (would theoretically
    // create and write a new hash, but the idempotency check
    // runs BEFORE the insert).
    const { id: userId2 } = await seedAdmin(stack.db, {
      email: "admin@example.com",
      password: "pw2",
      displayName: "Admin",
      memberships: [
        { tenantId: TENANT_DEV, tenantKey: "dev", tenantName: "Dev", roles: ["Admin"] },
      ],
    });
    expect(userId2).toBe(userId1);

    // Exactly one user row, with the original hash (matches pw1, not pw2).
    const users = await selectMany(stack.db, userTable);
    expect(users).toHaveLength(1);
    const valid = await verifyPassword(users[0]?.["passwordHash"] as string, "pw1");
    expect(valid).toBe(true);
    const invalid = await verifyPassword(users[0]?.["passwordHash"] as string, "pw2");
    expect(invalid).toBe(false);

    // Exactly one membership row.
    const memberships = await selectMany(stack.db, tenantMembershipsTable);
    expect(memberships).toHaveLength(1);

    // Exactly one .created event per aggregate type.
    const events = await selectMany<StoredEvent>(stack.db, eventsTable);
    const createdByType = events
      .filter((e) => e.type.endsWith(".created"))
      .reduce<Record<string, number>>((acc, e) => {
        acc[e.aggregateType] = (acc[e.aggregateType] ?? 0) + 1;
        return acc;
      }, {});
    expect(createdByType).toEqual({
      tenant: 1,
      user: 1,
      "tenant-membership": 1,
    });
  });
});

describe("seedAdmin without a password", () => {
  const memberships = [
    { tenantId: TENANT_DEV, tenantKey: "dev", tenantName: "Dev", roles: ["Admin"] },
  ];

  test("creates the user without a password hash", async () => {
    await seedAdmin(stack.db, { email: "nopw@example.com", displayName: "No Pw", memberships });

    const [user] = await selectMany(stack.db, userTable, { email: "nopw@example.com" });
    expect(user?.["passwordHash"] ?? null).toBeNull();
  });

  test("an existing account keeps its password hash", async () => {
    await seedAdmin(stack.db, {
      email: "keep@example.com",
      password: "secret-pw",
      displayName: "Keep",
      memberships,
    });

    await seedAdmin(stack.db, { email: "keep@example.com", displayName: "Keep", memberships });

    const [user] = await selectMany(stack.db, userTable, { email: "keep@example.com" });
    expect(await verifyPassword(user?.["passwordHash"] as string, "secret-pw")).toBe(true);
  });
});
