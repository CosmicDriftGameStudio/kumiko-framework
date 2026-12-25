// The account functions for static pages, called against the real routes.

import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  createLateBoundHolder,
  getSetCookieValue,
} from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD, storedAccount } from "../../__tests__/account-stage.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../../sessions/testing.ts";
import { restoreFetch, routeFetchToStack } from "../../shared/__tests__/fetch-test-utils.ts";
import { userTable } from "../../user/schema/user.ts";
import { getLockoutState } from "../lockout-store.ts";
import { signVerificationToken } from "../verification-token.ts";
import {
  acceptInviteSignedIn,
  acceptInviteWithNewAccount,
  confirmAccountUnlock,
  fetchInviteInfo,
  fetchSignupRegistrationStatus,
  logout,
  requestAccountUnlock,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
} from "../web/static-account.ts";
import { answersInTurn, authStackForSuite, INVITE, SIGNUP, unusedEmail } from "./auth-stage.ts";

const SECRET = "static-account-secret-static-account-secret";
const NEW_PASSWORD = "static-account-pw-1234";
const FORGED = "forged-token-value-123";
const DONE = { kind: "success", data: undefined } as const;

const mailedLink = (tokenTtlMinutes: number, path: string) => ({
  hmacSecret: SECRET,
  tokenTtlMinutes,
  appUrl: `https://app.example.com/${path}`,
});
const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");

const { stack, login, sentMails, mailedToken, inviteToken, accountInNewTenant } = authStackForSuite(
  {
    mails: true,
    features: [createAuthFoundationFeature(), createSessionsFeature()],
    auth: {
      passwordReset: mailedLink(15, "reset"),
      accountLockout: { maxFailedAttempts: 3, lockoutDurationMinutes: 1 },
      accountUnlock: mailedLink(15, "unlock-account"),
      emailVerification: { ...mailedLink(60, "verify"), mode: "strict" },
      invite: INVITE,
      signup: SIGNUP,
    },
    authConfig: sessionCallbacksFromLateBound(callbacks).asAuthConfig(),
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  },
);

beforeAll(() => {
  callbacks.set(createSessionCallbacks({ db: stack.db }));
});
beforeEach(() => routeFetchToStack(stack));
afterEach(restoreFetch);

test("the signup status is readable without a session", async () => {
  expect(await fetchSignupRegistrationStatus()).toEqual({
    kind: "success",
    data: { enabled: true },
  });
});

test("a password reset mails a link whose token sets the password", async () => {
  const { email } = await storedAccount(stack);
  expect(await requestPasswordReset(email, { locale: "en" })).toEqual(DONE);
  expect(await resetPassword(mailedToken(email), NEW_PASSWORD)).toEqual(DONE);
  expect((await resetPassword(FORGED, NEW_PASSWORD)).kind).toBe("failure");
});

test("a signed token verifies the address, a forged one does not", async () => {
  const { id } = await storedAccount(stack, { emailVerified: false });
  expect((await verifyEmail(FORGED)).kind).toBe("failure");
  expect(await verifyEmail(signVerificationToken(id, 60, SECRET).token)).toEqual(DONE);
  expect(await selectMany(stack.db, userTable, { id })).toMatchObject([{ emailVerified: true }]);
});

test("an account unlock mails a link whose token lifts the lockout", async () => {
  const { id, email } = await storedAccount(stack);
  await answersInTurn(3, () => login(email, "wrong"));
  expect((await getLockoutState(stack.redis.redis, id))?.lockedUntil).toBeTruthy();

  expect(await requestAccountUnlock(email, { locale: "en" })).toEqual(DONE);
  expect((await confirmAccountUnlock(FORGED)).kind).toBe("failure");
  expect(await confirmAccountUnlock(mailedToken(email))).toEqual(DONE);
  expect(await getLockoutState(stack.redis.redis, id)).toBeNull();
});

test("an invitation can be looked up until a new account accepts it", async () => {
  // The session checker rejects actors without a session of their own.
  const inviter = await withMintedSession(
    callbacks.get().sessionCreator,
    colleagueOf(await accountInNewTenant()),
  );
  const email = unusedEmail();
  const token = await inviteToken(inviter, email, "Editor");
  expect(sentMails.map(({ to }) => to)).toEqual([email]);

  expect(await fetchInviteInfo(token)).toEqual({
    kind: "success",
    data: { email, hasAccount: false, role: "Editor", companyName: "Stored tenant" },
  });
  expect(await acceptInviteWithNewAccount(token, NEW_PASSWORD)).toMatchObject({
    kind: "success",
    data: { status: "accepted", tenantId: inviter.tenantId },
  });
  expect((await fetchInviteInfo(token)).kind).toBe("failure");
});

test("accepting an invitation as a signed-in user fails without a session", async () => {
  // The route answers 401 with this code, which wins over the fallback of the function.
  expect(await acceptInviteSignedIn("any-token-value-1234")).toMatchObject({
    kind: "failure",
    reason: "missing_token",
  });
});

test("logout revokes the session the cookies belong to", async () => {
  const response = await login((await storedAccount(stack)).email, PASSWORD);
  const authCookie = getSetCookieValue(response, "kumiko_auth") ?? "";
  const csrfCookie = getSetCookieValue(response, "kumiko_csrf") ?? "";
  const headers = { Cookie: `kumiko_auth=${authCookie}` };
  const statusWithSession = async () =>
    (await stack.app.request("/api/auth/tenants", { headers })).status;
  expect(await statusWithSession()).toBe(200);

  routeFetchToStack(stack, { authCookie, csrfCookie });
  expect(await logout()).toEqual(DONE);

  expect(await statusWithSession()).toBe(401);
});
