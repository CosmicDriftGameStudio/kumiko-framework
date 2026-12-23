import { describe, expect, test } from "bun:test";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { PASSWORD, storedAccount } from "../../__tests__/account-stage.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import {
  answerOf,
  answersInTurn,
  authStackForSuite,
  bearer,
  REFUSED,
  unusedEmail,
} from "./auth-stage.ts";

type Stack = ReturnType<typeof authStackForSuite>["stack"];
const LIMITED = "429 rate_limited";
const times = (count: number, answer: string) => Array.from({ length: count }, () => answer);
const onFailClosed = () => {};

// Without a trusted hop the header is ignored and all addresses share one counter.
const postFrom = (stack: Stack, ip: string, path: string, payload: object) =>
  stack.http.raw("POST", `/api/auth/${path}`, payload, { "x-forwarded-for": ip });

describe("the limit of the login handler, 20 a minute per address", () => {
  // The route's own limit per address and email would answer first.
  const { stack, signIn } = authStackForSuite({
    authConfig: { loginRateLimit: null },
    trustedProxyHops: 1,
  });
  const failFrom = (ip: string) =>
    postFrom(stack, ip, "login", { email: unusedEmail(), password: "wrong-password" });

  test("stops an address that tries ever new emails, not another one", async () => {
    const answers = await answersInTurn(21, () => failFrom("10.60.0.1"));
    expect(answers).toEqual([...times(20, REFUSED), LIMITED]);
    expect(await answerOf(await failFrom("10.60.0.2"))).toBe(REFUSED);
    await signIn(await storedAccount(stack));
  });
});

describe("the login route's own limit per address and email", () => {
  const { stack } = authStackForSuite({
    authConfig: { loginRateLimit: createInMemoryLoginRateLimiter(3, 60_000) },
  });
  const loginAs = (email: string, password: string) =>
    postFrom(stack, "ignored", "login", { email, password });
  const failLogins = (email: string, count: number) =>
    answersInTurn(count, () => loginAs(email, "wrong"));

  test("also refuses the right password once it is reached", async () => {
    const { email } = await storedAccount(stack);
    expect(await failLogins(email, 4)).toEqual([...times(3, REFUSED), LIMITED]);
    expect(await answerOf(await loginAs(email, PASSWORD))).toBe(LIMITED);
  });

  test("starts again after a login", async () => {
    const { email } = await storedAccount(stack);
    await failLogins(email, 2);
    expect((await loginAs(email, PASSWORD)).status).toBe(200);
    expect(await failLogins(email, 3)).toEqual(times(3, REFUSED));
  });
});

describe("the framework's default limit for /api/auth", () => {
  // No `limit` here on purpose: this is about the default of 5 a minute.
  const { stack } = authStackForSuite({
    rateLimit: { auth: { onFailClosed } },
    trustedProxyHops: 1,
  });

  test("leaves out the tenant list", async () => {
    const headers = {
      ...bearer(await stack.jwt.sign(await storedAccount(stack))),
      "x-forwarded-for": "10.70.0.1",
    };
    const getTenants = () => stack.http.raw("GET", "/api/auth/tenants", undefined, headers);
    expect(await answersInTurn(10, getTenants)).toEqual(times(10, "200"));
    expect((await (await getTenants()).json()).tenants).toHaveLength(1);
  });

  test("stops the sixth login of an address", async () => {
    const failLogin = () =>
      postFrom(stack, "10.70.0.2", "login", { email: unusedEmail(), password: "wrong" });
    expect(await answersInTurn(5, failLogin)).toEqual(times(5, REFUSED));
    const blocked = await failLogin();
    expect(blocked.status).toBe(429);
    const error = { code: "rate_limited", details: { bucket: "l2" } };
    expect(await blocked.json()).toMatchObject({ error });
  });
});

describe("the limit for the public mail links, set to 2", () => {
  const appUrl = "https://app.example.com/link";
  const hmacSecret = "test-mail-link-secret-at-least-32-bytes!!";
  const { stack, sentMails } = authStackForSuite({
    mails: true,
    auth: {
      passwordReset: { hmacSecret, tokenTtlMinutes: 15, appUrl },
      emailVerification: { hmacSecret, tokenTtlMinutes: 60, mode: "strict", appUrl },
    },
    authConfig: {
      passwordReset: {
        requestHandler: AuthHandlers.requestPasswordReset,
        confirmHandler: AuthHandlers.resetPassword,
      },
      emailVerification: {
        requestHandler: AuthHandlers.requestEmailVerification,
        confirmHandler: AuthHandlers.verifyEmail,
      },
    },
    rateLimit: { auth: { limit: 2, windowSeconds: 60, onFailClosed } },
    trustedProxyHops: 1,
  });
  const requestReset = (ip: string, email = unusedEmail()) =>
    postFrom(stack, ip, "request-password-reset", { email });

  test("stops the third password reset of an address, not of another one", async () => {
    const answers = await answersInTurn(3, () => requestReset("10.50.0.1"));
    expect(answers).toEqual(["200", "200", LIMITED]);
    expect((await requestReset("10.50.0.2")).status).toBe(200);
  });

  test("stops the third email verification of an address", async () => {
    const forged = { token: "not-a-real-token.1.sig" };
    const answers = await answersInTurn(3, () =>
      postFrom(stack, "10.50.0.3", "verify-email", forged),
    );
    const refused = `422 ${AuthErrors.invalidVerificationToken}`;
    expect(answers).toEqual([refused, refused, LIMITED]);
  });

  // The route answers 200 even when its handler fails: only the mail proves that it ran.
  test("lets a real password reset through to its mail", async () => {
    const { email } = await storedAccount(stack);
    expect((await requestReset("10.50.0.4", email)).status).toBe(200);
    expect(sentMails.map(({ to }) => to)).toEqual([email]);
  });
});
