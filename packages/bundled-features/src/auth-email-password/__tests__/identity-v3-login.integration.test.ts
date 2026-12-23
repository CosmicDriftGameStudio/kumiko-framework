// End-to-end: a migrated user with an ASP.NET-Identity-V3-passwordHash can
// log in through the normal `auth-email-password.login` handler without
// completing a password reset first.
//
// This is the core BMC migration use case: legacy hashes are preserved 1:1,
// and login continues to work.

import { beforeEach, describe, expect, test } from "bun:test";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { TenantHandlers } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";

const systemAdmin = TestUsers.systemAdmin;
const encryptionKey = randomBytes(32).toString("base64");

// Build a V3-format hash with the BMC profile (HMACSHA256, 10000 iter,
// 16-byte salt). Mirrors the encoding in identity-v3-hash.test.ts — kept
// inline so this integration test stands alone.
function buildBmcStyleV3Hash(password: string, salt: Buffer): string {
  const subkey = pbkdf2Sync(password, salt, 10_000, 32, "sha256");
  const header = Buffer.alloc(13);
  header.writeUInt8(0x01, 0); // V3 format marker
  header.writeUInt32BE(1, 1); // PRF = HMACSHA256
  header.writeUInt32BE(10_000, 5); // iterations
  header.writeUInt32BE(salt.length, 9); // salt length
  return Buffer.concat([header, salt, subkey]).toString("base64");
}

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });

  return {
    features: [...identityFeatures(), createAuthEmailPasswordFeature()],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
      },
    },
  };
});

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
});

async function seedLegacyUser(
  email: string,
  password: string,
  displayName: string,
  tenantIds: readonly TenantId[],
): Promise<string> {
  // Seed the migrated user with the legacy hash 1:1 — no rehash, no reset.
  const passwordHash = buildBmcStyleV3Hash(password, randomBytes(16));
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash, displayName },
    systemAdmin,
  );
  for (const tenantId of tenantIds) {
    await seedTenantMembership(stack.db, { userId: created.id, tenantId, roles: ["User"] });
  }
  return created.id;
}

// The same public route (no JWT) the BMC frontend hits after the migration.
function login(email: string, password: string) {
  return stack.http.raw("POST", "/api/auth/login", { email, password });
}

describe("Identity-V3 password-hash compatibility", () => {
  test("legacy V3-hashed user can log in with the right password", async () => {
    const tenantId = "00000000-0000-4000-8000-000000000099" as TenantId;
    const password = "Migrated!Password-2025";
    const id = await seedLegacyUser("alice@legacy.example", password, "Alice Migrated", [tenantId]);

    const res = await login("alice@legacy.example", password);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(true);
    expect(body.user).toMatchObject({ id, tenantId });
  });

  test("legacy V3-hashed user is rejected with the wrong password", async () => {
    const tenantId = "00000000-0000-4000-8000-000000000098" as TenantId;
    await seedLegacyUser("bob@legacy.example", "right-password", "Bob Migrated", [tenantId]);

    const res = await login("bob@legacy.example", "wrong-password");
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error?.details?.reason).toBe(AuthErrors.invalidCredentials);
  });
});

// The disabled tenant is deliberately the FIRST membership, making it the candidate of the
// auto-select (preferred ?? memberships[0]) which must never pick it.
describe("login auto-select skips disabled tenants", () => {
  test("first membership disabled → login lands on the active tenant", async () => {
    const password = "Active!Tenant-2026";
    const disabledTenantId = "00000000-0000-4000-8000-000000000301" as TenantId;
    const activeTenantId = "00000000-0000-4000-8000-000000000302" as TenantId;
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: disabledTenantId, key: "ghost", name: "Ghost Corp" },
      systemAdmin,
    );
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: activeTenantId, key: "alive", name: "Alive Corp" },
      systemAdmin,
    );
    await stack.http.writeOk(TenantHandlers.disable, { id: disabledTenantId }, systemAdmin);

    const email = "carol@autoselect.example";
    const tenantIds = [disabledTenantId, activeTenantId];
    const id = await seedLegacyUser(email, password, "Carol Two-Tenants", tenantIds);

    const res = await login(email, password);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toMatchObject({ id, tenantId: activeTenantId });
  });
});
