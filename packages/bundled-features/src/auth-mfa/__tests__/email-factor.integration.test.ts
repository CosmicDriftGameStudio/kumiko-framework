import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import type { Account } from "../../__tests__/account-stage.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";
import { guestOf, MFA_OPTIONS, mfaStackForSuite, wrongCodeFor } from "./mfa-stage.ts";

const stage = mfaStackForSuite({ mfa: { factors: ["totp", "email"] } });
const { stack, sentMails, send, verify, startEmailFactor, lastMailedCode, mfaStatus } = stage;

const DISABLED = { enabled: false, method: null };

async function enrolledMember() {
  const member = await stage.seedMember();
  await stage.enrollEmailFactor(member);
  sentMails.length = 0;
  return member;
}

/** Signs in with the password, which mails the code for the returned challenge. */
async function challengeOf(member: Account): Promise<string> {
  const { status, challengeToken } = await stage.login(member);
  expect(status).toBe(200);
  if (!challengeToken) throw new Error("login did not return a challenge token");
  return challengeToken;
}

const confirmEnable = (requestId: string, code: string, user: SessionUser) =>
  send(AuthMfaHandlers.enableEmailConfirm, { requestId, code }, user);

const startDisable = (user: SessionUser) =>
  stack.http.writeOk<{ requestId: string }>(AuthMfaHandlers.disableEmailStart, {}, user);
const confirmDisable = (requestId: string, code: string, user: SessionUser) =>
  send(AuthMfaHandlers.disableEmailConfirm, { requestId, code }, user);

describe("enroll by mailed code", () => {
  test("start mails a code to the account address, confirm turns the factor on", async () => {
    const member = await stage.seedMember();
    const address = member.email;

    const { requestId, maskedEmail } = await startEmailFactor(member);
    expect(sentMails.map(({ to }) => to)).toEqual([address]);
    expect(maskedEmail).not.toContain(address.split("@")[0] ?? "");
    expect(maskedEmail).toEndWith("@example.com");

    expect(await confirmEnable(requestId, lastMailedCode(), member)).toMatchObject({
      enabled: true,
    });
    expect(await mfaStatus(member)).toEqual({ enabled: true, method: "email" });
  });

  test("a wrong code does not enable the factor", async () => {
    const member = await stage.seedMember();
    const { requestId } = await startEmailFactor(member);
    expect(await confirmEnable(requestId, wrongCodeFor(lastMailedCode()), member)).toBe(
      "422 invalid_email_code",
    );
    expect(await mfaStatus(member)).toEqual(DISABLED);
  });

  test("a code issued for another user is rejected", async () => {
    const alice = await stage.seedMember();
    const bob = await stage.seedMember({ tenants: [alice.tenantId] });
    const { requestId } = await startEmailFactor(alice);
    expect(await confirmEnable(requestId, lastMailedCode(), bob)).toBe("422 invalid_email_code");
  });
});

describe("sign-in challenge", () => {
  const resend = (challengeToken: string) =>
    stage.anonymousWrite(AuthMfaHandlers.emailChallengeResend, { challengeToken });

  async function resentToken(challengeToken: string): Promise<string> {
    const response = await resend(challengeToken);
    expect(response.status).toBe(200);
    return (await response.json()).data.challengeToken;
  }

  test("login mails a code, challenge-info says email, verify returns a session", async () => {
    const member = await enrolledMember();
    const challengeToken = await challengeOf(member);
    expect(sentMails.map(({ to }) => to)).toEqual([member.email]);

    const info = await stack.http.queryOk<{ method: string | null; maskedEmail?: string }>(
      AuthMfaQueries.challengeInfo,
      { challengeToken },
      guestOf(member),
    );
    expect(info.method).toBe("email");
    expect(info.maskedEmail).toEndWith("@example.com");

    expect(await verify(member, challengeToken, lastMailedCode())).toMatchObject({
      session: { id: member.id },
    });
  });

  test("a wrong code is rejected and five failures lock the account", async () => {
    const member = await enrolledMember();
    const challengeToken = await challengeOf(member);
    const code = lastMailedCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(await verify(member, challengeToken, wrongCodeFor(code))).toBe(
        "422 invalid_email_code",
      );
    }
    expect(await verify(member, challengeToken, code)).toBe("422 too_many_attempts");
  });

  test("resend invalidates the old code and returns a working new challenge", async () => {
    const member = await enrolledMember();
    const oldToken = await challengeOf(member);
    const oldCode = lastMailedCode();

    const newToken = await resentToken(oldToken);
    expect(sentMails).toHaveLength(2);

    expect(await verify(member, oldToken, oldCode)).toBe("422 email_code_expired");
    expect(await verify(member, newToken, oldCode)).toBe("422 invalid_email_code");
    expect(await verify(member, newToken, lastMailedCode())).toMatchObject({
      session: { id: member.id },
    });
  });

  test("a second resend inside the cooldown is refused", async () => {
    const newToken = await resentToken(await challengeOf(await enrolledMember()));
    expect(await outcomeOf(await resend(newToken))).toBe("422 resend_too_soon");
  });
});

describe("enrollment the tenant requires", () => {
  async function blockedMember(globalRoles?: readonly string[]) {
    const member = await stage.seedMember({ globalRoles });
    await stage.setPolicyAsSystem(member, "all");
    const { preauthSetupToken } = await stage.login(member);
    return { member, preauthSetupToken };
  }

  const startPreauth = (preauthSetupToken: string | undefined) =>
    stage.anonymousWrite(AuthMfaHandlers.enableEmailStartPreauth, { preauthSetupToken });

  async function startedConfirmation(preauthSetupToken: string | undefined) {
    const { data } = await (await startPreauth(preauthSetupToken)).json();
    return { setupToken: data.setupToken, code: lastMailedCode() };
  }

  test("a blocked login starts it anonymously through /api/write and gets the mail", async () => {
    const { preauthSetupToken } = await blockedMember();
    expect((await startPreauth(preauthSetupToken)).status).toBe(200);
    expect(sentMails).toHaveLength(1);
    expect(lastMailedCode()).toMatch(/^\d{6}$/);
  });

  test("two concurrent confirms store one factor, the loser gets mfa_already_enabled", async () => {
    const { preauthSetupToken } = await blockedMember();
    const confirmations = [
      await startedConfirmation(preauthSetupToken),
      await startedConfirmation(preauthSetupToken),
    ];
    const answers = await Promise.all(
      confirmations.map((payload) => stage.authPost("mfa/preauth-confirm", payload)),
    );
    const losers = answers.filter(({ isSuccess }) => isSuccess !== true);
    expect(losers.map(({ error }) => error?.details?.reason)).toStrictEqual([
      "mfa_already_enabled",
    ]);
  });

  test("a system admin keeps the global role through enrollment and next sign-in", async () => {
    const { member, preauthSetupToken } = await blockedMember(["SystemAdmin"]);
    const confirmation = await startedConfirmation(preauthSetupToken);
    const { user } = await stage.authPost("mfa/preauth-confirm", confirmation);
    expect(user?.roles.toSorted()).toEqual(["SystemAdmin", "User"]);

    const { session } = await stack.http.writeOk<{ session: SessionUser }>(
      AuthMfaHandlers.verify,
      { challengeToken: await challengeOf(member), code: lastMailedCode() },
      guestOf(member),
    );
    expect(session.roles.toSorted()).toEqual(["SystemAdmin", "User"]);
  });
});

describe("one active factor", () => {
  test("TOTP active: starting the e-mail factor is refused", async () => {
    const member = await stage.seedMember();
    await stage.enrollTotp(member);
    expect(await send(AuthMfaHandlers.enableEmailStart, {}, member)).toBe(
      "422 mfa_other_factor_active",
    );
  });

  test("e-mail active: starting TOTP is refused", async () => {
    const payload = { accountLabel: "me@example.com" };
    expect(await send(AuthMfaHandlers.enableStart, payload, await enrolledMember())).toBe(
      "422 mfa_other_factor_active",
    );
  });
});

test("disable needs a fresh mailed code and turns the factor off", async () => {
  const member = await enrolledMember();
  const { requestId } = await startDisable(member);
  expect(await confirmDisable(requestId, wrongCodeFor(lastMailedCode()), member)).toBe(
    "422 invalid_email_code",
  );

  const fresh = await startDisable(member);
  expect(await confirmDisable(fresh.requestId, lastMailedCode(), member)).toBeObject();
  expect(await mfaStatus(member)).toEqual(DISABLED);
});

test("enable and disable sign every other session out but keep the caller's", async () => {
  const member = await stage.seedMember();
  const [caller, other] = [await stage.signIn(member), await stage.signIn(member)];
  await stage.enrollEmailFactor(caller);
  expect(await stage.sessionState(caller)).toBe("live");
  expect(await stage.sessionState(other)).toBe("revoked");

  const later = await stage.signIn(member);
  const { requestId } = await startDisable(caller);
  expect(await confirmDisable(requestId, lastMailedCode(), caller)).toBeObject();
  expect(await stage.sessionState(caller)).toBe("live");
  expect(await stage.sessionState(later)).toBe("revoked");
});

describe("factors option", () => {
  test('default ["totp"] registers no e-mail handlers, but entity and shared queries', () => {
    const feature = createAuthMfaFeature(MFA_OPTIONS);
    const writes = Object.keys(feature.writeHandlers);
    expect(writes).toContain("enable-start");
    expect(writes.filter((name) => name.includes("email"))).toEqual([]);
    expect(Object.keys(feature.queryHandlers)).toContain("challenge-info");
    expect(feature.entities).toHaveProperty("user-mfa-email");
  });

  test('["email"] drops the TOTP-only handlers and keeps verify', () => {
    const feature = createAuthMfaFeature({ ...MFA_OPTIONS, factors: ["email"] });
    const writes = Object.keys(feature.writeHandlers);
    expect(writes).toEqual(expect.arrayContaining(["enable-email-start", "verify"]));
    expect(writes).not.toContain("enable-start");
    expect(writes).not.toContain("regenerate-recovery");
  });

  test("an empty or duplicated list is rejected", () => {
    expect(() => createAuthMfaFeature({ ...MFA_OPTIONS, factors: [] })).toThrow();
    expect(() => createAuthMfaFeature({ ...MFA_OPTIONS, factors: ["totp", "totp"] })).toThrow();
  });
});
