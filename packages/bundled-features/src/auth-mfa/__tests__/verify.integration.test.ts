import { describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { resetTenantLifecycleGateCacheForTests } from "../../tenant-lifecycle/lifecycle-gate.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";
import { challengeFor, guestOf, mfaStackForSuite } from "./mfa-stage.ts";

const stage = mfaStackForSuite({
  features: () => [createComplianceProfilesFeature(), createTenantLifecycleFeature()],
});
const { stack, verify } = stage;

async function enrolledMember() {
  const member = await stage.seedMember();
  const { secret, recoveryCode } = await stage.enrollTotp(member);
  const { id, tenantId } = member;
  return { member, secret, recoveryCode, sessionOfMember: { session: { id, tenantId } } };
}

describe("completing a two-step login", () => {
  test("a valid TOTP code returns the full session", async () => {
    const { member, secret, sessionOfMember } = await enrolledMember();
    expect(await verify(member, challengeFor(member), currentTotpCode(secret))).toMatchObject(
      sessionOfMember,
    );
  });

  test.each([
    ["keeps the user's timezone", { timezone: "Europe/Berlin" }, "Europe/Berlin"],
    ["omits an unset timezone", {}, undefined],
  ])("after a password login the session %s", async (_name, changes, timezone) => {
    const { member, secret, sessionOfMember } = await enrolledMember();
    await updateUserViaEventStore(stack.db, member.id, changes);
    const { status, challengeToken = "" } = await stage.login(member);
    expect(status).toBe(200);

    const { session } = await stack.http.writeOk<{ session: SessionUser }>(
      AuthMfaHandlers.verify,
      { challengeToken, code: currentTotpCode(secret) },
      guestOf(member),
    );
    expect({ session }).toMatchObject(sessionOfMember);
    expect(session.timezone).toBe(timezone);
  });

  test("a wrong TOTP code is rejected", async () => {
    const { member } = await enrolledMember();
    expect(await verify(member, challengeFor(member), "000000")).toBe("422 invalid_totp_code");
  });

  // An attacker would just log in again, so the replays below come with a fresh challenge.
  test("a recovery code works once", async () => {
    const { member, recoveryCode, sessionOfMember } = await enrolledMember();
    const signIn = () => verify(member, challengeFor(member), recoveryCode);
    expect(await signIn()).toMatchObject(sessionOfMember);
    expect(await signIn()).toBe("422 invalid_totp_code");
  });

  test("a TOTP code cannot be replayed on a fresh challenge (RFC 6238 §5.2)", async () => {
    const { member, secret, sessionOfMember } = await enrolledMember();
    const code = currentTotpCode(secret);
    expect(await verify(member, challengeFor(member), code)).toMatchObject(sessionOfMember);
    expect(await verify(member, challengeFor(member), code)).toBe("422 invalid_totp_code");
  });

  // The burned TOTP counter refuses it before the burned challenge token is even looked at.
  test("an exact duplicate of a verify is rejected", async () => {
    const { member, secret, sessionOfMember } = await enrolledMember();
    const [challengeToken, code] = [challengeFor(member), currentTotpCode(secret)];
    expect(await verify(member, challengeToken, code)).toMatchObject(sessionOfMember);
    expect(await verify(member, challengeToken, code)).toBe("422 invalid_totp_code");
  });

  test("a malformed challenge token is rejected without leaking account state", async () => {
    const { member } = await enrolledMember();
    expect(await verify(member, "not-a-real-token", "123456")).toBe("422 invalid_challenge_token");
  });

  test("a challenge for a user without MFA is rejected", async () => {
    const member = await stage.seedMember();
    expect(await verify(member, challengeFor(member), "123456")).toBe(
      "422 invalid_challenge_token",
    );
  });
});

describe("account state that changed since the password step", () => {
  const sql = (statement: string, values: readonly string[]) =>
    asRawClient(stack.db).unsafe(statement, [...values]);

  test.each<[string, (member: SessionUser) => Promise<unknown>]>([
    [
      "membership revoked, no fallback to global roles",
      ({ id: userId, tenantId }) =>
        sql(
          `DELETE FROM "${tenantMembershipsTable.tableName}" WHERE user_id = $1 AND tenant_id = $2`,
          [userId, tenantId],
        ),
    ],
    [
      "account restricted",
      ({ id }) => updateUserViaEventStore(stack.db, id, { status: USER_STATUS.Restricted }),
    ],
    [
      "user row deleted",
      ({ id }) => sql(`DELETE FROM "${userTable.tableName}" WHERE id = $1`, [id]),
    ],
  ])("%s: rejected", async (_change, change) => {
    const { member, secret } = await enrolledMember();
    const challengeToken = challengeFor(member);
    await change(member);
    expect(await verify(member, challengeToken, currentTotpCode(secret))).toBe(
      "422 invalid_challenge_token",
    );
  });

  // Dispatched directly: over HTTP the teardown gate answers 410 before the handler runs.
  test("tenant in teardown: rejected by the handler itself", async () => {
    const { member, secret } = await enrolledMember();
    const { tenantId } = member;
    const row = { id: tenantId, tenantId, key: `t-${tenantId.slice(-8)}`, name: "Tenant" };
    await seedRowViaEventStore(stack.db, tenantTable, { ...row, status: "destroying" });
    resetTenantLifecycleGateCacheForTests();

    const result = await stack.dispatcher.write(
      AuthMfaHandlers.verify,
      { challengeToken: challengeFor(member), code: currentTotpCode(secret) },
      guestOf(member),
    );
    expect(result).toMatchObject({
      isSuccess: false,
      error: { httpStatus: 422, details: { reason: "invalid_challenge_token" } },
    });
  });

  // Users are tenant-agnostic: their row may sit in another tenant than the one signed in to.
  test("a user row homed in a different tenant still verifies", async () => {
    const { member, secret, sessionOfMember } = await enrolledMember();
    const otherTenant = "00000000-0000-4000-8000-0000000000fe";
    await sql(`UPDATE "${userTable.tableName}" SET tenant_id = $1 WHERE id = $2`, [
      otherTenant,
      member.id,
    ]);
    expect(await verify(member, challengeFor(member), currentTotpCode(secret))).toMatchObject(
      sessionOfMember,
    );
  });
});
