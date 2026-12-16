// An admin resets a member's second factor: tenant boundary, rank, re-confirmation with own
// password and authenticator code, session revoke, mail to the member and the audit trail.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  asRawClient,
  configureEntityFieldEncryption,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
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
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers as AuthEmailPasswordHandlers } from "../../auth-email-password/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { ConfigHandlers, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers, PatQueries } from "../../personal-access-tokens/web/constants.ts";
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
import { mfaRequiredConfigHandle } from "../config.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaStatusCheckerFromFeature, mfaVerifierFromFeature } from "../feature-exports.ts";
import { userMfaEntity } from "../schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";
import { currentTotpCode, STEP_SECONDS } from "../totp.ts";
import { AuthMfaErrorCodes, AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";

const TENANT_A: TenantId = testTenantId(450);
const TENANT_B: TenantId = testTenantId(451);
const PASSWORD = "correct-horse-battery-2026"; // gitleaks:allow fake login password for the seeded test user
const APP_NAME = "Test Portal";
const emailTransport = createInMemoryTransport();
const emailByUserId = new Map<string, string>();

let stack: TestStack;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
    adminReset: { appName: APP_NAME },
    factors: ["totp", "email"],
    tenantMayTightenRequiredPolicy: true,
  });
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
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
        mfaVerifier: mfaVerifierFromFeature(authMfaFeature),
      }),
      authMfaFeature,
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
    configValuesTable,
    eventsTable,
  ]);
  await asRawClient(stack.db).unsafe(`DELETE FROM "${userSessionTable.tableName}"`);
  await asRawClient(stack.db).unsafe(`DELETE FROM "${apiTokenTable.tableName}"`);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
  emailByUserId.clear();
});

async function seedMember(
  name: string,
  tenantId: TenantId,
  roles: readonly string[],
): Promise<SessionUser> {
  const email = `${name.toLowerCase().replace(/\s/g, ".")}@example.com`;
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: await hashPassword(PASSWORD), displayName: name },
    TestUsers.systemAdmin,
  );
  emailByUserId.set(created.id, email);
  await seedTenantMembership(stack.db, { userId: created.id, tenantId, roles: [...roles] });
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

function lastMailedCode(): string {
  const match = /\b(\d{3}) (\d{3})\b/.exec(emailTransport.sent.at(-1)?.text ?? "");
  if (!match?.[1] || !match[2]) throw new Error("no mailed code found");
  return `${match[1]}${match[2]}`;
}

async function enrollEmailFactor(user: SessionUser): Promise<void> {
  const start = await stack.http.writeOk<{ requestId: string }>(
    AuthMfaHandlers.enableEmailStart,
    {},
    user,
  );
  await stack.http.writeOk(
    AuthMfaHandlers.enableEmailConfirm,
    { requestId: start.requestId, code: lastMailedCode() },
    user,
  );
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

type Actor = { readonly user: SessionUser; readonly secret: Buffer };

async function seedEnrolledActor(roles: readonly string[], tenantId = TENANT_A): Promise<Actor> {
  const user = await seedMember("Anna Admin", tenantId, roles);
  return { user, secret: await enrollTotp(user) };
}

// Each accepted TOTP counter is burned, so a second call in the same test needs the next step's
// code, which the verifier still accepts inside its +-1 step window.
const NEXT_TOTP_STEP_MS = STEP_SECONDS * 1000;

function resetPayload(actor: Actor, userId: string, offsetMs = 0) {
  return {
    userId,
    currentPassword: PASSWORD,
    mfaCode: currentTotpCode(actor.secret, Date.now() + offsetMs),
  };
}

describe("auth-mfa:write:admin-reset", () => {
  test("own tenant: removes the second factor, signs the member out, mails them and audits the admin", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollTotp(member);
    const sessionOne = await newSession(member);
    const sessionTwo = await newSession(member);
    emailTransport.sent.length = 0;

    await stack.http.writeOk(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, member.id),
      actor.user,
    );

    expect(await hasMfa(member)).toBe(false);
    expect(await sessionStatus(sessionOne, member.id)).toBe("revoked");
    expect(await sessionStatus(sessionTwo, member.id)).toBe("revoked");

    expect(emailTransport.sent).toHaveLength(1);
    const mail = emailTransport.sent[0];
    if (!mail) throw new Error("no reset mail sent");
    expect(mail.to).toBe(emailByUserId.get(member.id) ?? "");
    expect(mail.html).toContain("Anna Admin");
    expect(mail.html).toContain(APP_NAME);

    const deleted = (await selectMany(stack.db, eventsTable, {})).filter(
      (event) => event["type"] === "user-mfa.deleted",
    );
    expect(deleted).toHaveLength(1);
    expect(deleted[0]?.["createdBy"]).toBe(actor.user.id);
  });

  test("a member with the e-mail factor is reset too, and signing in asks for no mailed code", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollEmailFactor(member);
    expect(await hasMfa(member)).toBe(true);

    await stack.http.writeOk(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, member.id),
      actor.user,
    );

    expect(await hasMfa(member)).toBe(false);
    emailTransport.sent.length = 0;
    const login = await stack.http.raw("POST", "/api/auth/login", {
      email: emailByUserId.get(member.id),
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    expect(await login.json()).not.toHaveProperty("challengeToken");
    expect(
      emailTransport.sent.filter((mail) => mail.to === emailByUserId.get(member.id)),
    ).toHaveLength(0);
  });

  test("a member left with both factor rows loses both", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollTotp(member);
    await seedRowViaEventStore(stack.db, userMfaEmailTable, {
      userId: member.id,
      tenantId: TENANT_A,
      enabledAt: Temporal.Now.instant(),
    });

    await stack.http.writeOk(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, member.id),
      actor.user,
    );

    expect(await hasMfa(member)).toBe(false);
    const deletedTypes = (await selectMany(stack.db, eventsTable, {}))
      .map((event) => event["type"])
      .filter((type) => type === "user-mfa.deleted" || type === "user-mfa-email.deleted");
    expect(deletedTypes.sort()).toEqual(["user-mfa-email.deleted", "user-mfa.deleted"]);
  });

  test("in a tenant that requires a second factor, a reset member is asked to set one up at sign-in", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollTotp(member);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "all" },
      actor.user,
    );

    await stack.http.writeOk(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, member.id),
      actor.user,
    );

    const login = await stack.http.raw("POST", "/api/auth/login", {
      email: emailByUserId.get(member.id),
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    const body = await login.json();
    expect(body).toMatchObject({ mfaSetupRequired: true });
    expect(body).not.toHaveProperty("token");
  });

  test("an admin who has only the e-mail factor cannot reset", async () => {
    const actor = await seedMember("Anna Admin", TENANT_A, ["TenantAdmin"]);
    await enrollEmailFactor(actor);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollTotp(member);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { userId: member.id, currentPassword: PASSWORD, mfaCode: "123456" },
      actor,
    );

    expect(err.details).toMatchObject({ reason: AuthMfaErrorCodes.resetNeedsOwnMfa });
    expect(await hasMfa(member)).toBe(true);
  });

  test("revokes the member's access tokens of this tenant and leaves those of another tenant", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    const secret = await enrollTotp(member);
    // Enrolling used up the current code, so the tenant with the factor takes the next one.
    const mfaCode = currentTotpCode(secret, Date.now() + NEXT_TOTP_STEP_MS);
    const mint = (tenantId: TenantId) =>
      stack.http.writeOk(
        PatHandlers.create,
        { name: "ci", scopes: ["tokens:read"], currentPassword: PASSWORD, mfaCode },
        { ...member, tenantId },
      );
    await mint(TENANT_A);
    await mint(TENANT_B);

    await stack.http.writeOk(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, member.id),
      actor.user,
    );

    const rows = await selectMany<{ tenantId: string; revokedAt: string | null }>(
      stack.db,
      apiTokenTable,
      { userId: member.id },
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.tenantId === TENANT_A)?.revokedAt).not.toBeNull();
    expect(rows.find((row) => row.tenantId === TENANT_B)?.revokedAt).toBeNull();
  });

  test("a member of another tenant gets the same 403 as an unknown user", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const foreign = await seedMember("Fiona Foreign", TENANT_B, ["User"]);
    await enrollTotp(foreign);

    const foreignErr = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, foreign.id),
      actor.user,
    );
    const ghostErr = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, "00000000-0000-4000-8000-0000000000ff", NEXT_TOTP_STEP_MS),
      actor.user,
    );

    expect(foreignErr.httpStatus).toBe(403);
    expect(ghostErr.httpStatus).toBe(403);
    expect(ghostErr.details).toEqual(foreignErr.details);
    expect(await hasMfa(foreign)).toBe(true);
  });

  test("a member with a higher role is refused", async () => {
    const actor = await seedEnrolledActor(["Admin"]);
    const boss = await seedMember("Tina Tenantadmin", TENANT_A, ["TenantAdmin"]);
    await enrollTotp(boss);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, boss.id),
      actor.user,
    );

    expect(err.httpStatus).toBe(403);
    expect(await hasMfa(boss)).toBe(true);
  });

  test("a plain member cannot call it", async () => {
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    const secret = await enrollTotp(member);
    const other = await seedMember("Olga Other", TENANT_A, ["User"]);
    await enrollTotp(other);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload({ user: member, secret }, other.id),
      member,
    );

    expect(err.httpStatus).toBe(403);
    expect(await hasMfa(other)).toBe(true);
  });

  test("resetting oneself is rejected", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, actor.user.id),
      actor.user,
    );

    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({ reason: AuthMfaErrorCodes.cannotResetOwn });
    expect(await hasMfa(actor.user)).toBe(true);
  });

  test("a wrong password, a wrong code or a missing code leaves the member's second factor in place", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollTotp(member);

    const wrongPassword = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { ...resetPayload(actor, member.id), currentPassword: "not-the-password" },
      actor.user,
    );
    const wrongCode = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { ...resetPayload(actor, member.id), mfaCode: "000000" },
      actor.user,
    );
    const missingCode = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { userId: member.id, currentPassword: PASSWORD },
      actor.user,
    );

    expect(wrongPassword.details).toMatchObject({ reason: AuthMfaErrorCodes.reauthFailed });
    expect(wrongCode.details).toMatchObject({ reason: AuthMfaErrorCodes.reauthFailed });
    expect(missingCode.httpStatus).toBe(400);
    expect(await hasMfa(member)).toBe(true);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("an admin without a second factor of their own is rejected", async () => {
    const actor = await seedMember("Anna Admin", TENANT_A, ["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);
    await enrollTotp(member);

    const rightPassword = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { userId: member.id, currentPassword: PASSWORD, mfaCode: "123456" },
      actor,
    );
    const wrongPassword = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      { userId: member.id, currentPassword: "not-the-password", mfaCode: "123456" },
      actor,
    );

    expect(rightPassword.details).toMatchObject({ reason: AuthMfaErrorCodes.resetNeedsOwnMfa });
    expect(wrongPassword.details).toEqual(rightPassword.details);
    expect(wrongPassword.httpStatus).toBe(rightPassword.httpStatus);
    expect(await hasMfa(member)).toBe(true);
  });

  test("a member with the unranked DataProtectionOfficer role is refused", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const dpo = await seedMember("Dora Dpo", TENANT_A, ["DataProtectionOfficer"]);
    await enrollTotp(dpo);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, dpo.id),
      actor.user,
    );

    expect(err.httpStatus).toBe(403);
    expect(await hasMfa(dpo)).toBe(true);
  });

  test("a member without a second factor reports that there is nothing to reset", async () => {
    const actor = await seedEnrolledActor(["TenantAdmin"]);
    const member = await seedMember("Max Member", TENANT_A, ["User"]);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.adminReset,
      resetPayload(actor, member.id),
      actor.user,
    );

    expect(err.details).toMatchObject({ reason: AuthMfaErrorCodes.mfaNotEnabled });
  });
});
