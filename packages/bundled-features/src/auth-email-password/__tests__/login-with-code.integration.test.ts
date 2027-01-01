// Login code: six digits by mail sign in once. They prove the mailbox, so they also take an
// account with an unconfirmed address away from whoever registered it.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectSuccess } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type Account, PASSWORD } from "../../__tests__/account-stage.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import {
  confirmationOf,
  MFA_OPTIONS,
  requiredPolicy,
  type TotpStart,
  wrongCodeFor,
} from "../../auth-mfa/__tests__/mfa-stage.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaStatusCheckerFromFeature } from "../../auth-mfa/feature-exports.ts";
import { signMfaPreauthSetupToken } from "../../auth-mfa/mfa-preauth-setup-token.ts";
import { userMfaTable } from "../../auth-mfa/schema/user-mfa.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createAuthPasskeyFeature } from "../../auth-passkey/feature.ts";
import { userPasskeyTable } from "../../auth-passkey/schema/user-passkey.ts";
import { createSoftAuthenticator } from "../../auth-passkey/testing.ts";
import { AuthPasskeyHandlers } from "../../auth-passkey/web/constants.ts";
import { ConfigHandlers } from "../../config/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { withMintedSession } from "../../sessions/testing.ts";
import { credentialsChangedSince } from "../../shared/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS } from "../email-rate-limits.ts";
import { LOGIN_CODE_ATTACK_FAILURES, loginCodeStore } from "../login-code-store.ts";
import { AuthErrors, AuthQueries } from "../web/constants.ts";
import {
  answerOf,
  answersInTurn,
  authStackForSuite,
  INVITE,
  SIGNUP,
  unusedEmail,
} from "./auth-stage.ts";

const PLATFORM_TITLE = "Plattform Status";
const LOGIN_CODE = { appUrl: "https://app.example.com/login" };
const RP_ID = "example.test";
const ORIGIN = "https://login.example.test";
const WRONG_CODE = `422 ${AuthErrors.invalidLoginCode}`;

const mfaFeature = createAuthMfaFeature(MFA_OPTIONS);
const mfaStatusChecker = mfaStatusCheckerFromFeature(mfaFeature);
if (!mfaStatusChecker) throw new Error("auth-mfa feature exposes no status checker");

const { stack, post, postFrom, login, sentMails, mailedCode, inviteToken, accountInNewTenant } =
  authStackForSuite({
    mails: true,
    platformBrand: { title: PLATFORM_TITLE },
    features: [
      createAuthFoundationFeature(),
      createSessionsFeature(),
      mfaFeature,
      createAuthPasskeyFeature({ rpId: RP_ID, rpName: "Kumiko Test", origins: [ORIGIN] }),
    ],
    auth: {
      loginMethods: ["password", "code"],
      loginCode: LOGIN_CODE,
      mfaStatusChecker,
      invite: INVITE,
    },
    authConfig: {
      mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
      mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
    },
  });

type LoginCode = { readonly requestId: string; readonly code: string };

const requestCode = (email: string) => post("request-login-code", { email });
const loginWithCode = (loginCode: LoginCode) => post("login-with-code", loginCode);

async function mailedLoginCode({ email }: Pick<Account, "email">): Promise<LoginCode> {
  sentMails.length = 0;
  const { requestId } = await (await requestCode(email)).json();
  return { requestId, code: mailedCode() };
}

const userRow = async ({ id }: Account) => (await selectMany(stack.db, userTable, { id }))[0];

describe("a login code", () => {
  test("is mailed with a link and the platform brand, and signs in", async () => {
    const { id, tenantId, email } = await accountInNewTenant();

    const loginCode = await mailedLoginCode({ email });

    expect(sentMails.map(({ to }) => to)).toEqual([email]);
    const link = `${LOGIN_CODE.appUrl}?requestId=${loginCode.requestId}#code=`;
    expect(sentMails[0]?.text).toContain(link);
    expect(sentMails[0]?.text).toContain(PLATFORM_TITLE);
    const response = await loginWithCode(loginCode);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("kumiko_auth");
    expect(await response.json()).toMatchObject({ isSuccess: true, user: { id, tenantId } });
  });

  test("works once", async () => {
    const loginCode = await mailedLoginCode(await accountInNewTenant());
    const answers = await answersInTurn(2, () => loginWithCode(loginCode));
    expect(answers).toEqual(["200", WRONG_CODE]);
  });

  test("still works after a wrong one", async () => {
    const { requestId, code } = await mailedLoginCode(await accountInNewTenant());
    const wrong = await loginWithCode({ requestId, code: wrongCodeFor(code) });
    expect(await answerOf(wrong)).toBe(WRONG_CODE);
    expect((await loginWithCode({ requestId, code })).status).toBe(200);
  });

  test("requested for an unknown address gets the same answer and no mail", async () => {
    const known = await requestCode((await accountInNewTenant()).email);
    sentMails.length = 0;
    const unknown = await requestCode(unusedEmail());

    expect(unknown.status).toBe(known.status);
    const { requestId, ...rest } = await unknown.json();
    const keys = Object.keys({ requestId, ...rest });
    expect(keys.sort()).toEqual(Object.keys(await known.json()).sort());
    expect(requestId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(sentMails).toHaveLength(0);
    expect((await loginWithCode({ requestId, code: "123456" })).status).toBe(422);
  });

  test("is one of two offered login methods", async () => {
    const options = await stack.http.queryOk(AuthQueries.loginOptions, {}, TestUsers.systemAdmin);
    expect(options).toMatchObject({ loginMethods: ["password", "code"] });
  });
});

describe("an invitation next to the password login", () => {
  const invite = async (email: string) =>
    inviteToken(await accountInNewTenant({ roles: ["Admin"] }), email, "User");

  test("creates the account without asking for a password", async () => {
    const email = unusedEmail();

    const accepted = await post("invite-signup-complete", { token: await invite(email) });

    expect(accepted.status).toBe(200);
    const [user] = await selectMany<{ passwordHash: string | null }>(stack.db, userTable, {
      email,
    });
    expect(user?.passwordHash ?? null).toBeNull();
  });

  test("stores a password that is sent along, and it signs in", async () => {
    const email = unusedEmail();
    const password = "invitee-password-1234";

    const accepted = await post("invite-signup-complete", {
      token: await invite(email),
      password,
    });

    expect(accepted.status).toBe(200);
    expect((await login(email, password)).status).toBe(200);
  });

  test("refuses a password that is too short", async () => {
    const email = unusedEmail();

    const refused = await post("invite-signup-complete", {
      token: await invite(email),
      password: "short",
    });

    expect(refused.status).toBe(400);
    expect(await selectMany(stack.db, userTable, { email })).toHaveLength(0);
  });

  test("lets an existing account prove itself with a code instead of its password", async () => {
    const invitee = await accountInNewTenant();
    const token = await invite(invitee.email);

    const proof = await mailedLoginCode(invitee);
    const accepted = await post("invite-accept-with-login", {
      token,
      email: invitee.email,
      ...proof,
    });

    expect(accepted.status).toBe(200);
  });
});

// Without this exception strangers could lock out an owner who has no password.
describe("a code requested after strangers used up the hourly limit of the address", () => {
  const OWNER_IP = "10.90.0.1";

  test.each([
    ["is mailed to an address that signed in before", OWNER_IP, true],
    ["is refused to one that never did", "10.92.0.1", false],
  ])("%s", async (_title, ip, isMailed) => {
    const { email } = await accountInNewTenant();
    const first = await postFrom(OWNER_IP, "request-login-code", { email });
    const { requestId } = await first.json();
    const signIn = await postFrom(OWNER_IP, "login-with-code", { requestId, code: mailedCode() });
    expect(signIn.status).toBe(200);
    await answersInTurn(AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS + 2, (attempt) =>
      postFrom(`10.91.0.${attempt + 1}`, "request-login-code", { email }),
    );
    sentMails.length = 0;

    const response = await postFrom(ip, "request-login-code", { email });

    expect(response.ok).toBe(isMailed);
    expect(sentMails).toHaveLength(Number(isMailed));
  });
});

describe("signing in with a code", () => {
  const callbacks = () => createSessionCallbacks({ db: stack.db });
  const openSession = (account: Account) => withMintedSession(callbacks().sessionCreator, account);
  async function sessionState({ sid = "", id }: SessionUser): Promise<string> {
    const result = await callbacks().sessionChecker(sid, id);
    return typeof result === "string" ? result : result.status;
  }

  async function enrollTotp(user: SessionUser): Promise<void> {
    const start = await stack.http.writeOk<TotpStart>(AuthMfaHandlers.enableStart, {}, user);
    await stack.http.writeOk(AuthMfaHandlers.enableConfirm, confirmationOf(start), user);
  }
  async function enrollPasskey(user: SessionUser): Promise<void> {
    const { registerOptions, registerVerify } = AuthPasskeyHandlers;
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      registerOptions,
      {},
      user,
    );
    const response = createSoftAuthenticator(RP_ID).register(start.options, ORIGIN);
    const payload = { response, name: "Laptop", currentPassword: PASSWORD };
    await stack.http.writeOk(registerVerify, payload, user);
  }
  const factorsOf = async ({ id: userId }: Account) => ({
    totp: (await selectMany(stack.db, userMfaTable, { userId })).length,
    passkeys: (await selectMany(stack.db, userPasskeyTable, { userId })).length,
  });

  test("claims an unconfirmed account: whatever its earlier holder set up is gone", async () => {
    // A passkey needs a confirmed address, so the account is unconfirmed only after enrolling.
    const account = await accountInNewTenant();
    const attacker = await openSession(account);
    await enrollTotp(attacker);
    await enrollPasskey(attacker);
    await updateUserViaEventStore(stack.db, account.id, { emailVerified: false });
    const attackerSession = await openSession(account);
    expect(await factorsOf(account)).toEqual({ totp: 1, passkeys: 1 });

    const response = await loginWithCode(await mailedLoginCode(account));

    expect(response.status).toBe(200);
    const { mfaRequired, token, user } = await response.json();
    expect(mfaRequired).toBeUndefined();
    expect(token).toBeTypeOf("string");
    expect(user.id).toBe(account.id);
    expect(await sessionState(attackerSession)).toBe("revoked");
    expect(await factorsOf(account)).toEqual({ totp: 0, passkeys: 0 });
    expect(await userRow(account)).toMatchObject({ emailVerified: true, passwordHash: null });
    expect((await login(account.email)).status).toBe(401);
  });

  test("leaves a confirmed account alone and asks for its second factor", async () => {
    const account = await accountInNewTenant();
    await enrollTotp(await openSession(account));
    const otherSession = await openSession(account);

    const response = await loginWithCode(await mailedLoginCode(account));

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const { challengeToken, ...body } = await response.json();
    expect(challengeToken).toBeTypeOf("string");
    expect(body).toEqual({ isSuccess: true, mfaRequired: true });
    expect(await factorsOf(account)).toEqual({ totp: 1, passkeys: 0 });
    expect(await sessionState(otherSession)).toBe("live");
    expect((await userRow(account))?.["passwordHash"]).toBeTypeOf("string");
  });

  test("marks the credentials as changed for the claimed account only", async () => {
    const { redis } = stack.redis;
    const claimed = await accountInNewTenant({ emailVerified: false });
    const bystander = await accountInNewTenant();
    const beforeClaim = Date.now() - 1;
    expect((await loginWithCode(await mailedLoginCode(claimed))).status).toBe(200);

    expect(await credentialsChangedSince(redis, claimed.id, beforeClaim)).toBe(true);
    expect(await credentialsChangedSince(redis, claimed.id, Date.now() + 1_000)).toBe(false);
    expect(await credentialsChangedSince(redis, bystander.id, beforeClaim)).toBe(false);
  });
});

// The claim marks the credentials as changed once more after the commit, so its setup token
// carries the id of the claim instead of relying on when it was issued.
describe("a claim in a tenant that requires a second factor", () => {
  async function claimingLogin() {
    const account = await accountInNewTenant({ emailVerified: false });
    const system = createSystemUser(account.tenantId);
    expectSuccess(await stack.dispatcher.write(ConfigHandlers.set, requiredPolicy("all"), system));
    const response = await loginWithCode(await mailedLoginCode(account));
    expect(response.status).toBe(200);
    const { preauthSetupToken } = await response.json();
    expect(preauthSetupToken).toBeTypeOf("string");
    return { account, preauthSetupToken };
  }
  const startSetup = (preauthSetupToken: string) =>
    post("mfa/preauth-enable-start", { preauthSetupToken, accountLabel: "claimed@example.com" });

  test("sets up the new factor in the same sign-in", async () => {
    const { preauthSetupToken } = await claimingLogin();
    const start = await startSetup(preauthSetupToken);
    expect(start.status).toBe(200);
    const confirmed = await post("mfa/preauth-confirm", confirmationOf(await start.json()));
    expect(confirmed.status).toBe(200);
    expect((await confirmed.json()).token).toBeTypeOf("string");
  });

  test("refuses the setup token of a login that began before it", async () => {
    const beforeClaim = Temporal.Instant.fromEpochMilliseconds(Date.now() - 1);
    const { account, preauthSetupToken } = await claimingLogin();
    const { token } = signMfaPreauthSetupToken(
      { userId: account.id, tenantId: account.tenantId },
      15,
      MFA_OPTIONS.challengeTokenSecret,
      beforeClaim,
    );
    expect((await startSetup(token)).status).not.toBe(200);
    expect((await startSetup(preauthSetupToken)).status).toBe(200);
  });
});

describe("wrong codes for one account", () => {
  const issueCode = ({ id }: Account) => loginCodeStore.issue(stack.redis.redis, id);
  async function guess(account: Account): Promise<Response> {
    const { requestId, code } = await issueCode(account);
    return loginWithCode({ requestId, code: wrongCodeFor(code) });
  }
  async function accountUnderAttack(): Promise<Account> {
    const account = await accountInNewTenant();
    const answers = await answersInTurn(LOGIN_CODE_ATTACK_FAILURES, () => guess(account));
    expect(answers).toEqual(Array(LOGIN_CODE_ATTACK_FAILURES).fill(WRONG_CODE));
    return account;
  }
  /** Both codes for the same request. */
  async function wrongThenRight(account: Account): Promise<string[]> {
    const { requestId, code } = await issueCode(account);
    const codes = [wrongCodeFor(code), code];
    return answersInTurn(2, (attempt) => loginWithCode({ requestId, code: codes[attempt] ?? "" }));
  }

  test("never lock it: a fresh code works at the first try", async () => {
    const account = await accountUnderAttack();
    expect((await loginWithCode(await issueCode(account))).status).toBe(200);
  });

  test("leave one guess per request, even if the right code follows", async () => {
    expect(await wrongThenRight(await accountUnderAttack())).toEqual([WRONG_CODE, WRONG_CODE]);
  });

  test("leave more than one guess as long as they are few", async () => {
    expect(await wrongThenRight(await accountInNewTenant())).toEqual([WRONG_CODE, "200"]);
  });

  test("are forgotten after a successful login", async () => {
    const account = await accountUnderAttack();
    expect((await loginWithCode(await issueCode(account))).status).toBe(200);
    expect(await wrongThenRight(account)).toEqual([WRONG_CODE, "200"]);
  });
});

describe("an app that offers only the code", () => {
  const codeOnly = authStackForSuite({
    mails: true,
    auth: { loginMethods: ["code"], signup: SIGNUP },
    authConfig: { loginHandler: undefined },
  });

  test("signs up without a password, then the mailed code signs in", async () => {
    const email = unusedEmail();
    const token = await codeOnly.signupToken(email);
    // There is no password to choose after the link, so the mail must not promise one.
    const signupMail = codeOnly.sentMails.at(-1)?.text ?? "";
    expect(signupMail).toContain("confirm your");
    expect(signupMail.toLowerCase()).not.toContain("password");

    const confirmed = await codeOnly.post("signup-confirm", { token });
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get("set-cookie")).toContain("kumiko_auth=");
    const users = await selectMany(codeOnly.stack.db, userTable, { email });
    expect(users).toEqual([expect.objectContaining({ emailVerified: true })]);
    expect(users[0]?.["passwordHash"] ?? "").toBe("");

    const { requestId } = await (await codeOnly.post("request-login-code", { email })).json();
    // Without a page for a link the mail shows the code only in two groups.
    const groups = /\b(\d{3}) (\d{3})\b/.exec(codeOnly.sentMails.at(-1)?.text ?? "");
    const code = groups?.slice(1).join("");
    const response = await codeOnly.post("login-with-code", { requestId, code });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("kumiko_auth=");
    const user = { id: String(users[0]?.["id"]) };
    expect(await response.json()).toMatchObject({ isSuccess: true, user });
  });

  test("does not store a password sent with the confirmation", async () => {
    const email = unusedEmail();
    const token = await codeOnly.signupToken(email);
    const confirmed = await codeOnly.post("signup-confirm", { token, password: PASSWORD });
    expect(confirmed.status).toBe(200);
    const [user] = await selectMany(codeOnly.stack.db, userTable, { email });
    expect(user?.["passwordHash"] ?? "").toBe("");
  });

  test.each(["login", "request-password-reset"])("has no route %s", async (path) => {
    const payload = { email: unusedEmail(), password: PASSWORD };
    expect((await codeOnly.post(path, payload)).status).toBe(404);
  });

  test("names the code as its only login method", async () => {
    const admin = TestUsers.systemAdmin;
    expect(await codeOnly.stack.http.queryOk(AuthQueries.loginOptions, {}, admin)).toMatchObject({
      loginMethods: ["code"],
      passwordReset: false,
      accountUnlock: false,
      passkey: false,
    });
  });
});
