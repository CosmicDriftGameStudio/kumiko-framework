import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { USER_STATUS } from "../../user/index.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { signMfaPreauthSetupToken } from "../mfa-preauth-setup-token.ts";
import { verifyMfaSetupToken } from "../mfa-setup-token.ts";
import { userMfaTable } from "../schema/user-mfa.ts";
import { type AuthAnswer, confirmationOf, MFA_OPTIONS, mfaStackForSuite } from "./mfa-stage.ts";

const stage = mfaStackForSuite();
const { stack, authPost, login } = stage;

const start = (preauthSetupToken: string | undefined) =>
  authPost("mfa/preauth-enable-start", { preauthSetupToken, accountLabel: "me@example.com" });
const confirm = (payload: { setupToken?: string; code: string }) =>
  authPost("mfa/preauth-confirm", payload);

/** A member whose tenant requires MFA, stopped at the sign-in with a preauthSetupToken. */
async function blockedMember(globalRoles?: readonly string[]) {
  const member = await stage.seedMember({ globalRoles });
  await stage.setPolicyAsSystem(member, "all");
  const { preauthSetupToken } = await login(member);
  return { member, preauthSetupToken };
}

async function startedMember(globalRoles?: readonly string[]) {
  const { member, preauthSetupToken } = await blockedMember(globalRoles);
  return { member, started: await start(preauthSetupToken) };
}

const storedFactors = ({ id: userId }: { id: string }) =>
  selectMany(stack.db, userMfaTable, { userId });

function expectRefused(answer: AuthAnswer, reason: string) {
  expect(answer).toMatchObject({ status: 422, isSuccess: false, error: { details: { reason } } });
  expect(answer).not.toHaveProperty("token");
  expect(answer).not.toHaveProperty("setupToken");
}

describe("POST /auth/mfa/preauth-enable-start", () => {
  test("a valid preauthSetupToken mints setupToken, URI, recovery codes, no session", async () => {
    const { started } = await startedMember();

    expect(started).toMatchObject({ status: 200, isSuccess: true });
    expect(started).not.toHaveProperty("token");
    expect(started.otpauthUri).toContain("otpauth://totp/");
    expect(started.recoveryCodes).toHaveLength(8);

    const { setupToken = "" } = started;
    const verified = verifyMfaSetupToken(setupToken, MFA_OPTIONS.setupTokenSecret);
    if (!verified.ok) throw new Error("expected setupToken to verify");
    expect(verified.payload.totpSecretBase32).toBeTypeOf("string");
    expect(verified.payload.recoveryCodeHashes).toHaveLength(8);
  });

  test("a garbage token is refused", async () => {
    expectRefused(await start("not-a-real-token"), "invalid_challenge_token");
  });

  test("a token signed with the wrong secret is refused", async () => {
    const { id: userId, tenantId } = userOfNewTenant();
    const { setupTokenSecret } = MFA_OPTIONS;
    const { token } = signMfaPreauthSetupToken({ userId, tenantId }, 10, setupTokenSecret);
    expectRefused(await start(token), "invalid_challenge_token");
  });

  // The login no longer hands an enrolled user this token, so a fresh one is signed here.
  test("an already enrolled user gets mfa_already_enabled", async () => {
    const member = await stage.seedMember();
    await stage.enrollTotp(member);
    const { token } = signMfaPreauthSetupToken(
      { userId: member.id, tenantId: member.tenantId },
      10,
      MFA_OPTIONS.challengeTokenSecret,
    );
    expectRefused(await start(token), "mfa_already_enabled");
  });
});

describe("POST /auth/mfa/preauth-confirm", () => {
  test("completes enrollment and login, and the minted JWT authenticates", async () => {
    const { member, started } = await startedMember();
    const existing = await stage.signIn(member);

    const answer = await confirm(confirmationOf(started));
    expect(answer).toMatchObject({
      status: 200,
      isSuccess: true,
      user: { tenantId: member.tenantId },
    });
    expect(answer.token).toBeTypeOf("string");

    const me = await stack.http.raw(
      "POST",
      "/api/query",
      { type: "user:query:user:me", payload: {} },
      { Authorization: `Bearer ${answer.token}` },
    );
    expect(me.status).toBe(200);
    expect(await stage.sessionState(existing)).toBe("revoked");
  });

  test("a system admin keeps the global role in the session the enrollment opens", async () => {
    const { started } = await startedMember(["SystemAdmin"]);
    const { user } = await confirm(confirmationOf(started));
    expect(user?.roles.toSorted()).toEqual(["SystemAdmin", "User"]);
  });

  test("a stored timezone survives into the minted JWT", async () => {
    const { member, preauthSetupToken } = await blockedMember();
    await updateUserViaEventStore(stack.db, member.id, { timezone: "Asia/Tokyo" });

    const { status, token = "" } = await confirm(confirmationOf(await start(preauthSetupToken)));
    expect(status).toBe(200);
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString());
    expect(claims.timezone).toBe("Asia/Tokyo");
  });

  test("a wrong code is refused and stores no factor", async () => {
    const { member, started } = await startedMember();
    const { setupToken } = started;
    expectRefused(await confirm({ setupToken, code: "000000" }), "invalid_totp_code");
    expect(await storedFactors(member)).toHaveLength(0);
  });

  test("a replayed setupToken is burned and stores no second factor", async () => {
    const { member, started } = await startedMember();
    const confirmation = confirmationOf(started);
    expect((await confirm(confirmation)).status).toBe(200);
    expectRefused(await confirm(confirmation), "invalid_setup_token");
    expect(await storedFactors(member)).toHaveLength(1);
  });

  // Same secret and format, but without a tenantId: this route must not infer one.
  test("a setupToken issued to a signed-in user is refused", async () => {
    const { setupToken } = await stage.startTotp(await stage.seedMember());
    expectRefused(await confirm({ setupToken, code: "123456" }), "invalid_setup_token");
  });

  // Revoking sessions is outside the rolled-back transaction, so the status check comes first.
  test("a user restricted since the start is refused and keeps the other sessions", async () => {
    const { member, started } = await startedMember();
    const existing = await stage.signIn(member);
    await updateUserViaEventStore(stack.db, member.id, { status: USER_STATUS.Restricted });

    expectRefused(await confirm(confirmationOf(started)), "invalid_setup_token");
    expect(await stage.sessionState(existing)).not.toBe("revoked");
    expect(await storedFactors(member)).toHaveLength(0);
  });

  test("a garbage setupToken is refused", async () => {
    const answer = await confirm({ setupToken: "not-a-real-token", code: "123456" });
    expectRefused(answer, "invalid_setup_token");
  });
});

// What claiming an unconfirmed address or a password change does to a user's credentials.
describe("tokens that predate a credentials change", () => {
  const revokeEverything = ({ id }: { id: string }) =>
    revokeAllUserCredentials(stack.registry, stack.db, id, { redis: stack.redis.redis });

  test("an older setupToken cannot finish the enrollment", async () => {
    const { member, started } = await startedMember();
    await revokeEverything(member);
    expectRefused(await confirm(confirmationOf(started)), "invalid_setup_token");
    expect(await storedFactors(member)).toHaveLength(0);
  });

  test("an older preauthSetupToken cannot start an enrollment", async () => {
    const { member, preauthSetupToken } = await blockedMember();
    await revokeEverything(member);
    expectRefused(await start(preauthSetupToken), "invalid_challenge_token");
  });

  test("a fresh login after the revoke gets working tokens again", async () => {
    const { member } = await blockedMember();
    await revokeEverything(member);
    const { preauthSetupToken } = await login(member);
    expect((await confirm(confirmationOf(await start(preauthSetupToken)))).status).toBe(200);
  });
});
