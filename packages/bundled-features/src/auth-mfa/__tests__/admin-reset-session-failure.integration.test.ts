// When the member's sessions cannot be ended, the reset stops before the second factor is removed:
// nothing stays half-reset and the caller gets the sessions failure.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineFeature,
  defineWriteHandler,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { userMfaEntity } from "../schema/user-mfa.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";

const TENANT: TenantId = testTenantId(460);
const PASSWORD = "correct-horse-battery-2026"; // gitleaks:allow fake login password for the seeded test user

// Stands in for the sessions feature: the handler is looked up by its qualified name.
const failingSessionsFeature = defineFeature("sessions", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "user-session:revoke-all-for-user",
      schema: z.object({ userId: z.string(), tenantId: z.string().optional() }),
      access: { roles: access.privileged },
      description: "Test double that always fails.",
      handler: async () => writeFailure(new UnprocessableError("sessions_unavailable")),
    }),
  );
});

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => "unknown@test.local",
      }),
      createAuthFoundationFeature(),
      failingSessionsFeature,
      createAuthMfaFeature({
        setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
        issuer: "Kumiko Test",
        challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
        adminReset: { appName: "Test Portal" },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
  await stack.redis.flushNamespace();
});

async function seedMember(name: string, roles: readonly string[]): Promise<SessionUser> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email: `${name.toLowerCase().replace(/\s/g, ".")}@example.com`,
      passwordHash: await hashPassword(PASSWORD),
      displayName: name,
    },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT,
    roles: [...roles],
  });
  return { id: created.id, tenantId: TENANT, roles: [...roles] };
}

async function enrollTotp(user: SessionUser): Promise<Buffer> {
  const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
    AuthMfaHandlers.enableStart,
    { accountLabel: `${user.id}@example.com` },
    user,
  );
  const secret = base32Decode(
    new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "",
  );
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(secret) },
    user,
  );
  return secret;
}

describe("auth-mfa:write:admin-reset when ending the sessions fails", () => {
  test("keeps the member's second factor and reports the failure", async () => {
    const admin = await seedMember("Anna Admin", ["TenantAdmin"]);
    const secret = await enrollTotp(admin);
    const member = await seedMember("Max Member", ["User"]);
    await enrollTotp(member);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { userId: member.id, currentPassword: PASSWORD, mfaCode: currentTotpCode(secret) },
      admin,
    );

    expect(err.httpStatus).toBe(422);
    const status = await stack.http.queryOk<{ enabled: boolean }>(
      AuthMfaQueries.status,
      {},
      member,
    );
    expect(status.enabled).toBe(true);
  });
});
