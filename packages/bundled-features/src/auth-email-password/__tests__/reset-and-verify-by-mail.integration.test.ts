// Password reset and email verification: a mailed link carries a signed token that works once.
// Whoever asks for one never learns whether the address has an account.

import { describe, expect, test } from "bun:test";
import { LOCALE_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { resetTestTables, seedRow, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  type AccountOptions,
  PASSWORD,
  postAnonymously,
  storedAccount,
} from "../../__tests__/account-stage.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import {
  createSessionCallbacks,
  createSessionsFeature,
  userSessionTable,
} from "../../sessions/index.ts";
import { verifyPassword } from "../../shared/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import {
  AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS,
  AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS,
  AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS,
  AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS,
} from "../email-rate-limits.ts";
import { signResetToken } from "../reset-token.ts";
import { signVerificationToken } from "../verification-token.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import {
  answerOf,
  answersInTurn,
  authStackForSuite,
  mailsTo,
  REFUSED,
  SIGNUP,
  unusedEmail,
} from "./auth-stage.ts";

registerMailTranslations("de", localeDeBundle);

const RESET_SECRET = "reset-secret-reset-secret-reset-secret";
const VERIFY_SECRET = "verify-secret-verify-secret-verify-secret";
const RESET_URL = "https://app.example.com/reset";
const VERIFY_URL = "https://app.example.com/verify";
const UNLOCK_URL = "https://app.example.com/unlock-account";
const NEW_PASSWORD = "brand-new-pw-9876";

let now = 1_700_000_000_000;

const { stack, post, postFrom, login, sentMails, mailedToken } = authStackForSuite({
  mails: true,
  // A credential change revokes sessions through these two.
  features: [createAuthFoundationFeature(), createSessionsFeature()],
  auth: {
    passwordReset: { hmacSecret: RESET_SECRET, tokenTtlMinutes: 15, appUrl: RESET_URL },
    emailVerification: {
      hmacSecret: VERIFY_SECRET,
      tokenTtlMinutes: 60,
      mode: "strict",
      appUrl: VERIFY_URL,
    },
    accountUnlock: { hmacSecret: RESET_SECRET, tokenTtlMinutes: 15, appUrl: UNLOCK_URL },
    signup: SIGNUP,
  },
  anonymousAccess: { defaultTenantId: crypto.randomUUID() },
  rateLimitNowMs: () => now,
});

const unverified = (options: AccountOptions = {}) =>
  storedAccount(stack, { emailVerified: false, ...options });
const userRow = async (id: string) => (await selectMany(stack.db, userTable, { id }))[0];
const isPasswordOf = async (id: string, password: string) =>
  verifyPassword(String((await userRow(id))?.["passwordHash"]), password);

describe("asking for a link", () => {
  test.each([
    ["request-password-reset", "Set your password", RESET_URL],
    ["request-email-verification", "", VERIFY_URL],
  ])("%s mails it to a known address only, with the same answer", async (path, subject, url) => {
    const { email } = await unverified();

    const known = await post(path, { email });

    expect(known.status).toBe(200);
    expect(await known.json()).toEqual({ isSuccess: true });
    expect(sentMails.map(({ to }) => to)).toEqual([email]);
    expect(sentMails[0]?.subject).toContain(subject);
    expect(sentMails[0]?.text).toContain(`${url}?token=`);
    // Handlebars escapes "=" in interpolated href values.
    expect(sentMails[0]?.html).toContain(`${url}?token&#x3D;`);
    for (const payload of [{ email: unusedEmail() }, { wrong: "shape" }]) {
      const other = await post(path, payload);
      expect(other.status).toBe(200);
      expect(await other.json()).toEqual({ isSuccess: true });
    }
    expect(sentMails).toHaveLength(1);
  });

  test("to verify an address that is verified already sends no mail", async () => {
    const { email } = await storedAccount(stack);
    expect((await post("request-email-verification", { email })).status).toBe(200);
    expect(sentMails).toHaveLength(0);
  });

  test("with a safe returnTo carries it next to the token", async () => {
    const { email } = await unverified();
    await post("request-password-reset", { email, returnTo: "/a/settings" });
    expect(sentMails[0]?.text).toMatch(/\?token=[^&\s]+&returnTo=%2Fa%2Fsettings/);
  });

  test.each([
    ["request-password-reset", "an open redirect", "//evil.example", RESET_URL],
    ["request-password-reset", "an overlong value", `/${"a".repeat(5000)}`, RESET_URL],
    ["request-email-verification", "a safe path", "/a/settings", VERIFY_URL],
  ])("%s leaves %s as returnTo out of the mail", async (path, _title, returnTo, url) => {
    const { email } = await unverified();

    expect((await post(path, { email, returnTo })).status).toBe(200);

    expect(sentMails).toHaveLength(1);
    expect(sentMails[0]?.text).toContain(`${url}?token=`);
    expect(sentMails[0]?.text).not.toContain("returnTo");
  });

  test("shows the expiry in the time zone of the recipient, not of the request", async () => {
    const { id, email } = await unverified();
    await updateUserViaEventStore(stack.db, id, { timezone: "Asia/Tokyo" });
    await post("request-password-reset", { email });
    expect(sentMails[0]?.html).toContain("GMT+9");
    expect(sentMails[0]?.html).not.toContain("UTC");
  });

  test("in German mails German text", async () => {
    const { email } = await unverified();
    const german = { [LOCALE_HEADER_NAME]: "de" };
    await postFrom("10.86.0.1", "request-password-reset", { email }, german);
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0]?.subject).toContain("Passwort festlegen");
  });

  // POST /api/write returns the handler result as it is, so the result itself must be harmless.
  test.each([
    ["a password reset", AuthHandlers.requestPasswordReset, 1],
    ["an email verification", AuthHandlers.requestEmailVerification, 1],
    ["an account unlock", AuthHandlers.requestAccountUnlock, 1],
    ["a signup", AuthHandlers.signupRequest, 2],
  ])("through the write route tells nothing about %s", async (_title, type, mails) => {
    const ask = async (email: string) => {
      const response = await postAnonymously(stack, "/api/write", { type, payload: { email } });
      expect(await answerOf(response)).toBe("200");
      return (await response.text()).replace(/"expiresAt":"[^"]+"/, '"expiresAt":"some time"');
    };
    const known = await ask((await unverified()).email);
    expect(sentMails).toHaveLength(1);
    const token = mailedToken();
    const unknown = await ask(unusedEmail());

    expect(sentMails).toHaveLength(mails);
    expect(known).not.toContain(token);
    expect(unknown).not.toContain(mailedToken());
    const { isSuccess, data } = JSON.parse(known);
    expect(isSuccess).toBe(true);
    expect(data).toBeDefined();
    expect(data).not.toHaveProperty("token");
    expect(data).not.toHaveProperty("email");
    expect(JSON.parse(unknown)).toEqual({ isSuccess, data });
  });
});

// The route answers every request alike, so the limit shows only in the mails that go out.
describe("the limit of reset mails", () => {
  const ask = async (email: string, ip: string) => {
    const response = await postFrom(ip, "request-password-reset", { email });
    expect(response.status).toBe(200);
    expect(await response.clone().json()).toEqual({ isSuccess: true });
    return response;
  };

  test("stops one caller, while another still reaches the owner", async () => {
    const limit = AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS;
    const { email } = await unverified();

    await answersInTurn(limit + 1, () => ask(email, "10.84.0.1"));
    expect(mailsTo(sentMails, email)).toHaveLength(limit);
    await ask(email, "10.84.0.2");
    expect(mailsTo(sentMails, email)).toHaveLength(limit + 1);

    now += AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS * 1000;
    await ask(email, "10.84.0.1");
    expect(mailsTo(sentMails, email)).toHaveLength(limit + 2);
  });

  test("stops callers that change their address, for an hour", async () => {
    const limit = AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS;
    const { email } = await unverified();

    await answersInTurn(limit + 2, (attempt) => ask(email, `10.85.0.${attempt + 1}`));
    expect(mailsTo(sentMails, email)).toHaveLength(limit);

    now += AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS * 1000;
    await ask(email, "10.85.1.1");
    expect(mailsTo(sentMails, email)).toHaveLength(limit + 1);
  });
});

describe.each([
  {
    path: "reset-password",
    refused: `422 ${AuthErrors.invalidResetToken}`,
    sign: (id: string, secret = RESET_SECRET, at?: Temporal.Instant) =>
      signResetToken(id, 15, secret, at).token,
    confirm: (token: string) => post("reset-password", { token, newPassword: NEW_PASSWORD }),
    isDone: (id: string) => isPasswordOf(id, NEW_PASSWORD),
  },
  {
    path: "verify-email",
    refused: `422 ${AuthErrors.invalidVerificationToken}`,
    sign: (id: string, secret = VERIFY_SECRET, at?: Temporal.Instant) =>
      signVerificationToken(id, 60, secret, at).token,
    confirm: (token: string) => post("verify-email", { token }),
    isDone: async (id: string) => (await userRow(id))?.["emailVerified"],
  },
])("the token of $path", ({ refused, sign, confirm, isDone }) => {
  // The events of an account are in the system tenant, where it is no member. Writing to a tenant
  // of the memberships instead ends in a version conflict, answered as a bad token.
  test.each([
    ["a member of one tenant", [crypto.randomUUID()]],
    ["a member of none", []],
  ])("works once for %s", async (_title, tenants) => {
    const { id } = await unverified({ tenants });
    const [created] = await storedEvents(stack.db, { aggregateId: id });
    expect(created).toMatchObject({ aggregateType: "user", tenantId: SYSTEM_TENANT_ID });
    const token = sign(id);

    const response = await confirm(token);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isSuccess: true });
    expect(await isDone(id)).toBe(true);
    expect(await answerOf(await confirm(token))).toBe(refused);
  });

  test.each([
    ["tampered with", (id: string) => `${sign(id).slice(0, -3)}XXX`],
    ["of another deployment", (id: string) => sign(id, "wrong-secret-wrong-secret-wrong!!")],
    [
      "expired",
      (id: string) => sign(id, undefined, Temporal.Now.instant().subtract({ hours: 25 })),
    ],
  ])("is refused when %s", async (_title, tokenFor) => {
    const { id } = await unverified();
    expect(await answerOf(await confirm(tokenFor(id)))).toBe(refused);
    expect(await isDone(id)).toBe(false);
  });

  const projectionOnly = "fixture plants a projection row without its event";

  // It is marked as used before the write, and released when that write fails.
  test("works again after an attempt that failed before the write", async () => {
    const { id } = await unverified();
    const token = sign(id);
    const row = { ...(await userRow(id)) };

    await resetTestTables(stack.db, [userTable]);
    expect(await answerOf(await confirm(token))).toBe(refused);

    await seedRow(stack.db, userTable, row, { projectionOnly });
    expect((await confirm(token)).status).toBe(200);
  });

  test("is refused for a row with neither events nor a membership", async () => {
    const donor = await userRow((await unverified()).id);
    const orphan = { ...donor, id: crypto.randomUUID(), email: unusedEmail() };
    await seedRow(stack.db, userTable, orphan, { projectionOnly });
    expect(await answerOf(await confirm(sign(orphan.id)))).toBe(refused);
    expect(await isDone(orphan.id)).toBe(false);
  });
});

describe("a reset token", () => {
  test.each([
    ["too short", "tiny"],
    ["on the list of common ones", "password1"],
  ])("does not set a password that is %s", async (_title, newPassword) => {
    const { id } = await unverified();
    const { token } = signResetToken(id, 15, RESET_SECRET);
    expect((await post("reset-password", { token, newPassword })).status).toBe(400);
  });

  test("replaces the old password and ends the sessions, an invalid one does neither", async () => {
    const { sessionCreator } = createSessionCallbacks({ db: stack.db });
    const account = await unverified();
    const id = await sessionCreator(account, { ip: "127.0.0.1", userAgent: "test" });
    const isRevoked = async () =>
      (await selectMany(stack.db, userSessionTable, { id })).map(
        (row) => row["revokedAt"] !== null,
      );
    const reset = (token: string) => post("reset-password", { token, newPassword: NEW_PASSWORD });

    expect((await reset("fake.1234567890.whatever")).status).toBe(422);
    expect(await isRevoked()).toEqual([false]);
    expect(await isPasswordOf(account.id, PASSWORD)).toBe(true);

    expect((await reset(signResetToken(account.id, 15, RESET_SECRET).token)).status).toBe(200);
    expect(await isRevoked()).toEqual([true]);
    expect(await isPasswordOf(account.id, PASSWORD)).toBe(false);
  });

  test("used up leaves a verification token with the same expiry usable", async () => {
    const { id } = await unverified();
    const at = Temporal.Now.instant();
    const { token } = signResetToken(id, 15, RESET_SECRET, at);
    const verification = signVerificationToken(id, 15, VERIFY_SECRET, at);

    const reset = await post("reset-password", { token, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(200);
    expect((await post("verify-email", { token: verification.token })).status).toBe(200);
  });

  test("does not verify an address, even when signed with the same secret", async () => {
    const { token } = signResetToken((await unverified()).id, 60, VERIFY_SECRET);
    const response = await post("verify-email", { token });
    expect(await answerOf(response)).toBe(`422 ${AuthErrors.invalidVerificationToken}`);
  });
});

describe("a login where the address has to be verified", () => {
  // The password comes first: a wrong one must not tell that the address waits for verification.
  test.each([
    ["is refused without it", false, PASSWORD, `403 ${AuthErrors.emailNotVerified}`],
    ["with a wrong password says only that", false, "nope", REFUSED],
    ["works with it", true, PASSWORD, "200"],
  ])("%s", async (_title, emailVerified, password, answer) => {
    const { email } = await storedAccount(stack, { emailVerified });
    const response = await login(email, password);
    expect(await answerOf(response)).toBe(answer);
    const { isSuccess = false, token } = await response.json();
    expect(isSuccess).toBe(emailVerified);
    expect(typeof token).toBe(emailVerified ? "string" : "undefined");
  });
});
