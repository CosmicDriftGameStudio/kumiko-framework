// A tenant admin's second-factor reset also removes the member's passkeys: one on the lost device
// would sign in with the device PIN alone. Passkeys are global, so the member is then signed out
// in every tenant. A member of other tenants keeps the passkeys; without passkeys the reset stays tenant-bound.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  asRawClient,
  configureEntityFieldEncryption,
  insertOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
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
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers as AuthEmailPasswordHandlers } from "../../auth-email-password/web/constants.ts";
import { EXT_ADMIN_RESET_CLEANUP } from "../../auth-foundation/index.ts";
import { createAuthPasskeyFeature } from "../../auth-passkey/feature.ts";
import { userPasskeyEntity, userPasskeyTable } from "../../auth-passkey/schema/user-passkey.ts";
import { AuthPasskeyHandlers } from "../../auth-passkey/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { mintPatToken } from "../../personal-access-tokens/hash.ts";
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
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
import { mfaStatusCheckerFromFeature, mfaVerifierFromFeature } from "../feature-exports.ts";
import { userMfaEntity } from "../schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaErrorCodes, AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";

const TENANT_A: TenantId = testTenantId(460);
const TENANT_B: TenantId = testTenantId(461);
const PASSWORD = "[REDACTED:API key param]"; // gitleaks:allow fake login password for the seeded test user
const emailTransport = createInMemoryTransport();
const emailByUserId = new Map<string, string>();

// A provider whose earlier count says "removable" while its remove finds the member in another tenant
// by now and deletes nothing: the window between the two calls of one admin reset.
let staleProviderActive = false;
const staleProviderFeature = defineFeature("stale-reset-provider", (r) => {
  r.requires({ features: ["auth-foundation"] });
  r.systemScope();
  r.queryHandler(
    defineQueryHandler({
      name: "stale-count",
      systemScope: true,
      schema: z.object({ userId: z.string(), actingTenantId: z.string() }),
      access: { roles: access.system },
      agent: { expose: false },
      handler: async () => ({ count: staleProviderActive ? 1 : 0, removable: staleProviderActive }),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "stale-remove",
      systemScope: true,
      schema: z.object({ userId: z.string(), actingTenantId: z.string() }),
      access: { roles: access.system },
      agent: { expose: false },
      handler: async () => ({ isSuccess: true, data: { removed: 0 } }),
    }),
  );
  r.applyExtension({
    name: EXT_ADMIN_RESET_CLEANUP,
    entity: "stale-credential",
    countQn: "stale-reset-provider:query:stale-count",
    removeQn: "stale-reset-provider:write:stale-remove",
  });
});

let stack: TestStack;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
    adminReset: { appName: "Test Portal" },
  });
  const mfaVerifier = mfaVerifierFromFeature(authMfaFeature);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async (userId) => emailByUserId.get(userId) ?? "unknown@test.local",
      }),
      createAuthFoundationFeature(),
      staleProviderFeature,
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        scopes: { users: { label: "Users", read: ["user:query:*"] } },
      }),
      authMfaFeature,
      createAuthPasskeyFeature({
        rpId: "example.test",
        rpName: "Kumiko Test",
        origins: ["https://login.example.test"],
        ...(mfaVerifier !== undefined && { mfaVerifier }),
      }),
      createAuthEmailPasswordFeature({
        mfaStatusChecker: mfaStatusCheckerFromFeature(authMfaFeature),
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthEmailPasswordHandlers.login,
    },
  });
  sessionCallbacks = createSessionCallbacks({ db: stack.db });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, userPasskeyEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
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
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    userMfaEmailTable,
    userPasskeyTable,
    apiTokenTable,
    configValuesTable,
    eventsTable,
  ]);
  await asRawClient(stack.db).unsafe(`DELETE FROM "${userSessionTable.tableName}"`);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
  emailByUserId.clear();
});

async function seedMember(
  name: string,
  tenantIds: readonly TenantId[],
  roles: readonly string[],
): Promise<SessionUser> {
  const [tenantId] = tenantIds;
  if (tenantId === undefined) throw new Error("a member needs at least one tenant");
  const email = `${name.toLowerCase().replace(/\s/g, ".")}@example.com`;
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: await hashPassword(PASSWORD), displayName: name },
    TestUsers.systemAdmin,
  );
  emailByUserId.set(created.id, email);
  for (const id of tenantIds) {
    await seedTenantMembership(stack.db, { userId: created.id, tenantId: id, roles: [...roles] });
  }
  return { id: created.id, tenantId, roles: [...roles] };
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

async function seedPasskey(user: SessionUser): Promise<void> {
  await seedRowViaEventStore(stack.db, userPasskeyTable, {
    userId: user.id,
    credentialId: `credential-${user.id}`,
    publicKey: "test-public-key",
    signCount: 0,
    transports: "[]",
    name: "Lost phone",
    backedUp: false,
  });
}

async function passkeyCount(user: SessionUser): Promise<number> {
  return (await selectMany(stack.db, userPasskeyTable, { userId: user.id })).length;
}

async function hasMfa(user: SessionUser): Promise<boolean> {
  const status = await stack.http.queryOk<{ enabled: boolean }>(AuthMfaQueries.status, {}, user);
  return status.enabled;
}

async function newSession(user: SessionUser): Promise<string> {
  return sessionCallbacks.sessionCreator(user, { ip: "127.0.0.1", userAgent: "test" });
}

async function sessionStatus(sid: string, userId: string): Promise<string> {
  const result = await sessionCallbacks.sessionChecker(sid, userId);
  return typeof result === "string" ? result : result.status;
}

async function seedAccessToken(user: SessionUser, tenantId: TenantId): Promise<string> {
  const { hash, prefix } = mintPatToken("api");
  const id = generateId();
  await insertOne(stack.db, apiTokenTable, {
    id,
    userId: user.id,
    tenantId,
    name: "automation",
    tokenHash: hash,
    prefix,
    scopes: JSON.stringify(["users:read"]),
    createdAt: getTemporal().Now.instant(),
    kind: "api",
    expiresAt: getTemporal().Now.instant().add({ hours: 24 }),
    revokedAt: null,
    lastUsedAt: null,
  });
  return id;
}

async function isTokenRevoked(tokenId: string): Promise<boolean> {
  const [row] = await selectMany<{ revokedAt: unknown }>(stack.db, apiTokenTable, { id: tokenId });
  return row?.revokedAt !== null && row?.revokedAt !== undefined;
}

async function seedEnrolledAdmin(): Promise<{ user: SessionUser; secret: Buffer }> {
  const user = await seedMember("Anna Admin", [TENANT_A], ["TenantAdmin"]);
  return { user, secret: await enrollTotp(user) };
}

function resetPayload(admin: { secret: Buffer }, userId: string) {
  return { userId, currentPassword: PASSWORD, mfaCode: currentTotpCode(admin.secret) };
}

describe("auth-mfa:write:admin-reset with passkeys", () => {
  test("a member of this tenant only loses factor and passkey and every session", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A], ["User"]);
    await enrollTotp(member);
    await seedPasskey(member);
    const session = await newSession(member);

    const result = await stack.http.writeOk<{ reset: boolean; passkeys: string }>(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, member.id),
      admin.user,
    );

    expect(result).toMatchObject({ reset: true, passkeys: "removed" });
    expect(await hasMfa(member)).toBe(false);
    expect(await passkeyCount(member)).toBe(0);
    expect(await sessionStatus(session, member.id)).toBe("revoked");
  });

  test("removing the passkeys signs the member out everywhere and ends their access tokens, whatever tenant they were minted in", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A], ["User"]);
    await enrollTotp(member);
    await seedPasskey(member);
    const sessionElsewhere = await newSession({ ...member, tenantId: TENANT_B });
    const tokenElsewhere = await seedAccessToken(member, TENANT_B);
    const tokenHere = await seedAccessToken(member, TENANT_A);

    await stack.http.writeOk(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, member.id),
      admin.user,
    );

    expect(await sessionStatus(sessionElsewhere, member.id)).toBe("revoked");
    expect(await isTokenRevoked(tokenElsewhere)).toBe(true);
    expect(await isTokenRevoked(tokenHere)).toBe(true);
  });

  test("a member of this tenant only with just a passkey is reset too", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A], ["User"]);
    await seedPasskey(member);

    const result = await stack.http.writeOk<{ passkeys: string }>(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, member.id),
      admin.user,
    );

    expect(result.passkeys).toBe("removed");
    expect(await passkeyCount(member)).toBe(0);
  });

  test("a member of two tenants keeps the passkey and the session in the other tenant", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A, TENANT_B], ["User"]);
    await enrollTotp(member);
    await seedPasskey(member);
    const sessionInA = await newSession(member);
    const sessionInB = await newSession({ ...member, tenantId: TENANT_B });

    const result = await stack.http.writeOk<{ reset: boolean; passkeys: string }>(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, member.id),
      admin.user,
    );

    expect(result).toMatchObject({ reset: true, passkeys: "kept" });
    expect(await hasMfa(member)).toBe(false);
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionStatus(sessionInA, member.id)).toBe("revoked");
    expect(await sessionStatus(sessionInB, member.id)).not.toBe("revoked");
  });

  test("a member of two tenants with only a passkey has nothing to reset", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A, TENANT_B], ["User"]);
    await seedPasskey(member);
    const session = await newSession(member);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, member.id),
      admin.user,
    );

    expect(err.details).toMatchObject({ reason: AuthMfaErrorCodes.mfaNotEnabled });
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionStatus(session, member.id)).not.toBe("revoked");
  });

  test("the passkey provider itself refuses to remove the passkeys of a member of two tenants", async () => {
    const member = await seedMember("Max Member", [TENANT_A, TENANT_B], ["User"]);
    await seedPasskey(member);
    const session = await newSession(member);

    const result = await stack.dispatcher.write(
      AuthPasskeyHandlers.adminResetRemove,
      { userId: member.id, actingTenantId: TENANT_A },
      createSystemUser(TENANT_A),
    );

    expect(result.isSuccess).toBe(true);
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionStatus(session, member.id)).not.toBe("revoked");
  });

  test("a count gone stale before the removal still signs the member out in this tenant and reports the passkeys as kept", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A, TENANT_B], ["User"]);
    await enrollTotp(member);
    await seedPasskey(member);
    const sessionInA = await newSession(member);
    staleProviderActive = true;
    try {
      const result = await stack.http.writeOk<{ reset: boolean; passkeys: string }>(
        AuthMfaHandlers.adminReset,
        resetPayload(admin, member.id),
        admin.user,
      );

      expect(result).toMatchObject({ reset: true, passkeys: "kept" });
    } finally {
      staleProviderActive = false;
    }
    expect(await hasMfa(member)).toBe(false);
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionStatus(sessionInA, member.id)).toBe("revoked");
  });

  test("a member with neither factor nor passkey stays untouched and keeps the session", async () => {
    const admin = await seedEnrolledAdmin();
    const member = await seedMember("Max Member", [TENANT_A], ["User"]);
    const session = await newSession(member);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, member.id),
      admin.user,
    );

    expect(err.details).toMatchObject({ reason: AuthMfaErrorCodes.mfaNotEnabled });
    expect(await sessionStatus(session, member.id)).not.toBe("revoked");
  });

  test("a passkey of a member from another tenant is left alone", async () => {
    const admin = await seedEnrolledAdmin();
    const foreign = await seedMember("Fiona Foreign", [TENANT_B], ["User"]);
    await seedPasskey(foreign);

    await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(admin, foreign.id),
      admin.user,
    );

    expect(await passkeyCount(foreign)).toBe(1);
  });
});
