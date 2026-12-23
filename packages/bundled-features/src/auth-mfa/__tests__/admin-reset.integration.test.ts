import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  seedRowViaEventStore,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { EXT_ADMIN_RESET_CLEANUP } from "../../auth-foundation/index.ts";
import { createAuthPasskeyFeature } from "../../auth-passkey/feature.ts";
import { userPasskeyTable } from "../../auth-passkey/schema/user-passkey.ts";
import { AuthPasskeyHandlers } from "../../auth-passkey/web/constants.ts";
import { ConfigHandlers } from "../../config/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers, PatQueries } from "../../personal-access-tokens/web/constants.ts";
import { mfaVerifierFromFeature } from "../feature-exports.ts";
import { userMfaEmailTable } from "../schema/user-mfa-email.ts";
import { currentTotpCode, STEP_SECONDS } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";
import { mfaStackForSuite, PASSWORD, requiredPolicy } from "./mfa-stage.ts";

const APP_NAME = "Test Portal";

type Admin = { readonly user: SessionUser; readonly secret: Buffer };

function adminResetStage({ mfa, features, ...rest }: Parameters<typeof mfaStackForSuite>[0] = {}) {
  const stage = mfaStackForSuite({
    ...rest,
    mfa: { adminReset: { appName: APP_NAME }, ...mfa },
    features: (mfaFeature) => [
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
      }),
      ...(features?.(mfaFeature) ?? []),
    ],
  });

  async function seedAdmin(role = "TenantAdmin"): Promise<Admin> {
    const user = await stage.seedMember({ displayName: "Anna Admin", roles: [role] });
    return { user, secret: (await stage.enrollTotp(user)).secret };
  }

  const resetPayload = ({ secret }: Admin, { id: userId }: { id: string }, at = Date.now()) => ({
    userId,
    currentPassword: PASSWORD,
    mfaCode: currentTotpCode(secret, at),
  });

  return {
    ...stage,
    seedAdmin,
    resetPayload,
    reset: (admin: Admin, member: SessionUser) =>
      stage.send(AuthMfaHandlers.adminReset, resetPayload(admin, member), admin.user),

    /** An admin and, in the same tenant, a member who is not enrolled yet. */
    async seedPair(role = "User") {
      const admin = await seedAdmin();
      const { tenantId } = admin.user;
      return { admin, member: await stage.seedMember({ tenants: [tenantId], roles: [role] }) };
    },

    hasMfa: async (user: SessionUser) => (await stage.mfaStatus(user)).enabled,

    createToken: (user: SessionUser, tenantId: TenantId) =>
      stage.stack.http.writeOk(
        PatHandlers.create,
        { name: "ci", scopes: ["tokens:read"] },
        { ...user, tenantId, signedInAt: Math.floor(Date.now() / 1000) },
      ),

    async tokensOf({ id: userId }: SessionUser) {
      const rows = await selectMany<{ tenantId: string; revokedAt: unknown }>(
        stage.stack.db,
        apiTokenTable,
        { userId },
      );
      return Object.fromEntries(
        rows.map(({ tenantId, revokedAt }) => [tenantId, revokedAt === null ? "live" : "revoked"]),
      );
    },
  };
}

describe("admin-reset", () => {
  const stage = adminResetStage({
    mfa: { factors: ["totp", "email"], tenantMayTightenRequiredPolicy: true },
  });
  const { stack, sentMails, send, seedMember, seedPair, enrollTotp, reset, hasMfa } = stage;

  test("removes the factor, signs the member out, mails them and audits the admin", async () => {
    const { admin, member } = await seedPair();
    await enrollTotp(member);
    const sessions = [await stage.signIn(member), await stage.signIn(member)];
    sentMails.length = 0;

    expect(await reset(admin, member)).toMatchObject({ reset: true });

    expect(await hasMfa(member)).toBe(false);
    expect(await Promise.all(sessions.map(stage.sessionState))).toEqual(["revoked", "revoked"]);
    expect(sentMails.map(({ to }) => to)).toEqual([`${member.id}@delivery.test`]);
    expect(sentMails[0]?.html).toContain("Anna Admin");
    expect(sentMails[0]?.html).toContain(APP_NAME);

    const deleted = await selectMany<{ createdBy: string }>(stack.db, eventsTable, {
      type: "user-mfa.deleted",
      tenantId: member.tenantId,
    });
    expect(deleted.map(({ createdBy }) => createdBy)).toEqual([admin.user.id]);
  });

  test("the e-mail factor is reset too, and signing in asks for no mailed code", async () => {
    const { admin, member } = await seedPair();
    await stage.enrollEmailFactor(member);
    expect(await hasMfa(member)).toBe(true);

    expect(await reset(admin, member)).toMatchObject({ reset: true });
    expect(await hasMfa(member)).toBe(false);

    sentMails.length = 0;
    const answer = await stage.login(member);
    expect(answer.status).toBe(200);
    expect(answer).not.toHaveProperty("challengeToken");
    expect(sentMails).toEqual([]);
  });

  test("a member left with both factor rows loses both", async () => {
    const { admin, member } = await seedPair();
    const { id: userId, tenantId } = member;
    await enrollTotp(member);
    const enabledAt = Temporal.Now.instant();
    await seedRowViaEventStore(stack.db, userMfaEmailTable, { userId, tenantId, enabledAt });

    expect(await reset(admin, member)).toMatchObject({ reset: true });
    expect(await hasMfa(member)).toBe(false);
    const types = (await storedEvents(stack.db, { tenantId })).map(({ type }) => type);
    expect(types.filter((type) => /^user-mfa.*\.deleted$/.test(type)).toSorted()).toEqual([
      "user-mfa-email.deleted",
      "user-mfa.deleted",
    ]);
  });

  test("where the tenant requires MFA, the reset member has to set it up at sign-in", async () => {
    const { admin, member } = await seedPair();
    await enrollTotp(member);
    await stack.http.writeOk(ConfigHandlers.set, requiredPolicy("all"), admin.user);
    expect(await reset(admin, member)).toMatchObject({ reset: true });

    const answer = await stage.login(member);
    expect(answer).toMatchObject({ status: 200, mfaSetupRequired: true });
    expect(answer).not.toHaveProperty("token");
  });

  test("revokes the access tokens of this tenant and leaves those of another", async () => {
    const { admin, member } = await seedPair();
    await enrollTotp(member);
    const { tenantId: elsewhere } = userOfNewTenant();
    await stage.createToken(member, member.tenantId);
    await stage.createToken(member, elsewhere);

    expect(await reset(admin, member)).toMatchObject({ reset: true });
    expect(await stage.tokensOf(member)).toEqual({
      [member.tenantId]: "revoked",
      [elsewhere]: "live",
    });
  });

  test("a member of another tenant gets the same 403 as an unknown user", async () => {
    const admin = await stage.seedAdmin();
    const foreign = await seedMember();
    await enrollTotp(foreign);
    const refusalFor = (target: { id: string }, at?: number) =>
      stack.http.writeErr(
        AuthMfaHandlers.adminReset,
        stage.resetPayload(admin, target, at),
        admin.user,
      );

    const foreignRefusal = await refusalFor(foreign);
    // The accepted code is burned; the verifier also takes the one of the next step.
    const nextStep = Date.now() + STEP_SECONDS * 1000;
    const ghost = { id: "00000000-0000-4000-8000-0000000000ff" };
    const ghostRefusal = await refusalFor(ghost, nextStep);

    expect(foreignRefusal.httpStatus).toBe(403);
    expect(ghostRefusal.httpStatus).toBe(403);
    expect(ghostRefusal.details).toEqual(foreignRefusal.details);
    expect(await hasMfa(foreign)).toBe(true);
  });

  test.each([
    ["an Admin may not reset a TenantAdmin", "Admin", "TenantAdmin", "403 access_denied"],
    ["the unranked DPO is refused", "TenantAdmin", "DataProtectionOfficer", "403 access_denied"],
    ["a plain member cannot call it", "User", "User", "403 access_denied"],
  ])("%s", async (_name, callerRole, targetRole, refusal) => {
    const caller = await stage.seedAdmin(callerRole);
    const target = await seedMember({ tenants: [caller.user.tenantId], roles: [targetRole] });
    await enrollTotp(target);
    expect(await reset(caller, target)).toBe(refusal);
    expect(await hasMfa(target)).toBe(true);
  });

  test("resetting oneself is rejected", async () => {
    const admin = await stage.seedAdmin();
    expect(await reset(admin, admin.user)).toBe("422 cannot_reset_own");
    expect(await hasMfa(admin.user)).toBe(true);
  });

  test("a wrong password, wrong code or missing code leaves the member's factor", async () => {
    const { admin, member } = await seedPair();
    await enrollTotp(member);
    const resetWith = (changes: object) =>
      send(
        AuthMfaHandlers.adminReset,
        { ...stage.resetPayload(admin, member), ...changes },
        admin.user,
      );

    expect(await resetWith({ currentPassword: "not-the-password" })).toBe("422 reauth_failed");
    expect(await resetWith({ mfaCode: "000000" })).toBe("422 reauth_failed");
    expect(await resetWith({ mfaCode: undefined })).toStartWith("400 ");
    expect(await hasMfa(member)).toBe(true);
    expect(sentMails).toEqual([]);
  });

  test("an admin with only the e-mail factor cannot reset", async () => {
    const user = await seedMember({ roles: ["TenantAdmin"] });
    await stage.enrollEmailFactor(user);
    const member = await seedMember({ tenants: [user.tenantId] });
    await enrollTotp(member);
    const payload = { userId: member.id, currentPassword: PASSWORD, mfaCode: "123456" };
    expect(await send(AuthMfaHandlers.adminReset, payload, user)).toBe("422 reset_needs_own_mfa");
    expect(await hasMfa(member)).toBe(true);
  });

  // The same answer for both passwords, or the handler would tell which one is right.
  test("an admin without any factor is rejected, whatever the password", async () => {
    const user = await seedMember({ roles: ["TenantAdmin"] });
    const member = await seedMember({ tenants: [user.tenantId] });
    await enrollTotp(member);
    const refusalWith = (currentPassword: string) =>
      stack.http.writeErr(
        AuthMfaHandlers.adminReset,
        { userId: member.id, currentPassword, mfaCode: "123456" },
        user,
      );

    const [right, wrong] = [await refusalWith(PASSWORD), await refusalWith("not-the-password")];
    expect(right.details).toMatchObject({ reason: "reset_needs_own_mfa" });
    expect(wrong.details).toEqual(right.details);
    expect(wrong.httpStatus).toBe(right.httpStatus);
    expect(await hasMfa(member)).toBe(true);
  });

  test("a member without a second factor has nothing to reset", async () => {
    const { admin, member } = await seedPair();
    expect(await reset(admin, member)).toBe("422 mfa_not_enabled");
  });
});

describe("admin-reset with passkeys", () => {
  // For these users the count says "removable" while the removal, a moment later, finds the
  // member in another tenant by now and deletes nothing.
  const staleCountFor = new Set<string>();
  const cleanupPayload = z.object({ userId: z.string(), actingTenantId: z.string() });
  const staleProviderFeature = defineFeature("stale-reset-provider", (r) => {
    r.requires({ features: ["auth-foundation"] });
    r.systemScope();
    r.queryHandler(
      defineQueryHandler({
        name: "stale-count",
        systemScope: true,
        schema: cleanupPayload,
        access: { roles: access.system },
        agent: { expose: false },
        handler: async ({ payload }) => {
          const removable = staleCountFor.has(payload.userId);
          return { count: Number(removable), removable };
        },
      }),
    );
    r.writeHandler(
      defineWriteHandler({
        name: "stale-remove",
        systemScope: true,
        schema: cleanupPayload,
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

  const stage = adminResetStage({
    features: (mfaFeature) => {
      const mfaVerifier = mfaVerifierFromFeature(mfaFeature);
      const passkeyFeature = createAuthPasskeyFeature({
        rpId: "example.test",
        rpName: "Kumiko Test",
        origins: ["https://login.example.test"],
        ...(mfaVerifier !== undefined && { mfaVerifier }),
      });
      return [staleProviderFeature, passkeyFeature];
    },
  });
  const { stack, seedMember, enrollTotp, reset, hasMfa, signIn, sessionState } = stage;

  const seedPasskey = ({ id: userId }: SessionUser) =>
    seedRowViaEventStore(stack.db, userPasskeyTable, {
      userId,
      credentialId: `credential-${userId}`,
      publicKey: "test-public-key",
      signCount: 0,
      transports: "[]",
      name: "Lost phone",
      backedUp: false,
    });
  const passkeyCount = async ({ id: userId }: SessionUser) =>
    (await selectMany(stack.db, userPasskeyTable, { userId })).length;

  async function memberWithPasskey() {
    const { admin, member } = await stage.seedPair();
    await seedPasskey(member);
    return { admin, member };
  }

  async function memberOfTwoTenants() {
    const admin = await stage.seedAdmin();
    const { tenantId: elsewhere } = userOfNewTenant();
    const member = await seedMember({ tenants: [admin.user.tenantId, elsewhere] });
    await seedPasskey(member);
    return { admin, member, elsewhere };
  }

  test("a member of this tenant only loses factor, passkey and session", async () => {
    const { admin, member } = await memberWithPasskey();
    await enrollTotp(member);
    const session = await signIn(member);

    expect(await reset(admin, member)).toMatchObject({ reset: true, passkeys: "removed" });
    expect(await hasMfa(member)).toBe(false);
    expect(await passkeyCount(member)).toBe(0);
    expect(await sessionState(session)).toBe("revoked");
  });

  test("removing the passkeys ends sessions and access tokens in every tenant", async () => {
    const { admin, member } = await memberWithPasskey();
    await enrollTotp(member);
    const { tenantId: elsewhere } = userOfNewTenant();
    const sessionElsewhere = await signIn({ ...member, tenantId: elsewhere });
    await stage.createToken(member, elsewhere);
    await stage.createToken(member, member.tenantId);

    expect(await reset(admin, member)).toMatchObject({ reset: true });
    expect(await sessionState(sessionElsewhere)).toBe("revoked");
    expect(await stage.tokensOf(member)).toEqual({
      [elsewhere]: "revoked",
      [member.tenantId]: "revoked",
    });
  });

  test("a member of this tenant only with just a passkey is reset too", async () => {
    const { admin, member } = await memberWithPasskey();
    expect(await reset(admin, member)).toMatchObject({ passkeys: "removed" });
    expect(await passkeyCount(member)).toBe(0);
  });

  test("a member of two tenants keeps the passkey and the other tenant's session", async () => {
    const { admin, member, elsewhere } = await memberOfTwoTenants();
    await enrollTotp(member);
    const sessionHere = await signIn(member);
    const sessionElsewhere = await signIn({ ...member, tenantId: elsewhere });

    expect(await reset(admin, member)).toMatchObject({ reset: true, passkeys: "kept" });
    expect(await hasMfa(member)).toBe(false);
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionState(sessionHere)).toBe("revoked");
    expect(await sessionState(sessionElsewhere)).not.toBe("revoked");
  });

  test("a member of two tenants with only a passkey has nothing to reset", async () => {
    const { admin, member } = await memberOfTwoTenants();
    const session = await signIn(member);
    expect(await reset(admin, member)).toBe("422 mfa_not_enabled");
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionState(session)).not.toBe("revoked");
  });

  test("the provider itself keeps the passkeys of a member of two tenants", async () => {
    const { member } = await memberOfTwoTenants();
    const session = await signIn(member);
    const result = await stack.dispatcher.write(
      AuthPasskeyHandlers.adminResetRemove,
      { userId: member.id, actingTenantId: member.tenantId },
      createSystemUser(member.tenantId),
    );
    expect(result.isSuccess).toBe(true);
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionState(session)).not.toBe("revoked");
  });

  test("a stale count still signs the member out here and reports the passkeys kept", async () => {
    const { admin, member } = await memberOfTwoTenants();
    await enrollTotp(member);
    const session = await signIn(member);
    staleCountFor.add(member.id);

    expect(await reset(admin, member)).toMatchObject({ reset: true, passkeys: "kept" });
    expect(await hasMfa(member)).toBe(false);
    expect(await passkeyCount(member)).toBe(1);
    expect(await sessionState(session)).toBe("revoked");
  });

  test("a member with neither factor nor passkey keeps the session", async () => {
    const { admin, member } = await stage.seedPair();
    const session = await signIn(member);
    expect(await reset(admin, member)).toBe("422 mfa_not_enabled");
    expect(await sessionState(session)).not.toBe("revoked");
  });

  test("a passkey of a member from another tenant is left alone", async () => {
    const admin = await stage.seedAdmin();
    const foreign = await seedMember();
    await seedPasskey(foreign);
    expect(await reset(admin, foreign)).toBe("403 access_denied");
    expect(await passkeyCount(foreign)).toBe(1);
  });
});

describe("admin-reset when ending the sessions fails", () => {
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
  const stage = adminResetStage({ sessions: failingSessionsFeature });

  test("keeps the member's second factor and reports the failure", async () => {
    const { admin, member } = await stage.seedPair();
    await stage.enrollTotp(member);
    expect(await stage.reset(admin, member)).toBe("422 sessions_unavailable");
    expect(await stage.hasMfa(member)).toBe(true);
  });
});
