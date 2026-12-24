import { describe, expect, test } from "bun:test";
import { getSetCookies } from "@cosmicdrift/kumiko-testing/helpers";
import type { SessionUser } from "../../engine/types/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import type { WriteResult } from "../../pipeline/dispatcher.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { PUBLIC_API_PATHS } from "../api-constants.ts";
import type { AuthRoutesConfig, LoginRateLimiter } from "../auth-routes.ts";
import { createJwtHelper } from "../jwt.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";
import { answerOf, authApp, post, recordingDispatcher, TEST_JWT_SECRET } from "./auth-stage.ts";

const APPLE = "auth-apple:write:exchange";
const LOGIN_LINK = "auth-email-password:write:login-with-link";
const sessionResult = (session: SessionUser = TestUsers.user): WriteResult => ({
  isSuccess: true,
  data: { kind: "auth-session", session },
});
const REJECTED = writeFailure(new UnprocessableError("invalid_credentials"));

function exchangeApp(overrides: Partial<AuthRoutesConfig> = {}, result = sessionResult()) {
  const { dispatcher, writes } = recordingDispatcher(result);
  const app = authApp({ sessionExchangeHandlers: { apple: APPLE }, ...overrides }, dispatcher);
  const exchange = (body: unknown = { method: "apple", payload: {} }) =>
    post(app, "/api/auth/session-exchange", body);
  return { exchange, writes };
}

/** Notes every call; `reserving` limiters also hold a reservation that can be refunded. */
function recordingLimiter({ reserving = false, allowed = true, refund = async () => {} } = {}) {
  const calls: string[] = [];
  const limiter: LoginRateLimiter = {
    check: async (key) => {
      calls.push(`check ${key}`);
      return allowed;
    },
    reset: async (key) => {
      calls.push(`reset ${key}`);
    },
    ...(reserving && {
      reserve: async (key: string) => {
        calls.push(`reserve ${key}`);
        return { allowed, window: "w-1" };
      },
      refund: async (key: string, window: string) => {
        calls.push(`refund ${key} in ${window}`);
        await refund();
      },
    }),
  };
  return { limiter, calls };
}

const KEY = "unknown|session-exchange:apple";

describe("POST /auth/session-exchange", () => {
  test("a known method mints a session from its own handler", async () => {
    const { exchange, writes } = exchangeApp();
    const payload = { idToken: "abc" };
    const res = await exchange({ method: "apple", payload });
    expect(res.status).toBe(200);
    const body: { isSuccess: boolean; token: string } = await res.json();
    expect(body.isSuccess).toBe(true);
    expect(body.token.length).toBeGreaterThan(20);
    expect(getSetCookies(res).get(AUTH_COOKIE_BASE)).toBeDefined();
    expect(writes.map(({ type, payload: sent }) => [type, sent])).toEqual([[APPLE, payload]]);
  });

  test("a signedInAt the handler put on the session never reaches the token", async () => {
    const signedInAt = Math.floor(Date.now() / 1000);
    const { exchange } = exchangeApp({}, sessionResult({ ...TestUsers.user, signedInAt }));
    const { token }: { token: string } = await (await exchange()).json();
    expect((await createJwtHelper(TEST_JWT_SECRET).verify(token)).auth_time).toBeUndefined();
  });

  test.each([
    ["an unknown method", { method: "google", payload: {} }, "unknown_method"],
    ["__proto__", { method: "__proto__", payload: {} }, "unknown_method"],
    ["toString", { method: "toString", payload: {} }, "unknown_method"],
    ["constructor", { method: "constructor", payload: {} }, "unknown_method"],
    ["a malformed body", { method: 42 }, "invalid_body"],
  ])("%s is 400 and never reaches the dispatcher", async (_label, body, error) => {
    const { exchange, writes } = exchangeApp();
    const res = await exchange(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ isSuccess: false, error });
    expect(writes).toEqual([]);
  });

  test("a handler error is mapped through loginErrorStatusMap", async () => {
    const loginErrorStatusMap = { invalid_credentials: 401 };
    expect((await exchangeApp({ loginErrorStatusMap }, REJECTED).exchange()).status).toBe(401);
  });

  test.each([
    ["an MFA challenge", { kind: "mfa-challenge", challengeToken: "x" }],
    ["a string", "nope"],
    ["null", null],
    ["an empty object", {}],
  ])("%s from the handler is a 500 without cookies", async (_label, data) => {
    const res = await exchangeApp({}, { isSuccess: true, data }).exchange();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ isSuccess: false, error: "invalid_exchange_result" });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  test("is public, and not mounted without sessionExchangeHandlers", async () => {
    expect(PUBLIC_API_PATHS.has("/api/auth/session-exchange")).toBe(true);
    const { exchange } = exchangeApp({ sessionExchangeHandlers: undefined });
    expect((await exchange()).status).toBe(404);
  });
});

describe("session-exchange rate limit", () => {
  test("a success refunds its reservation once, with its window, and never resets", async () => {
    const { limiter, calls } = recordingLimiter({ reserving: true });
    expect((await exchangeApp({ loginRateLimit: limiter }).exchange()).status).toBe(200);
    expect(calls).toEqual([`reserve ${KEY}`, `refund ${KEY} in w-1`]);
  });

  test("a failing refund leaves the exchange successful", async () => {
    const refund = async () => {
      throw new Error("redis down");
    };
    const { limiter } = recordingLimiter({ reserving: true, refund });
    const res = await exchangeApp({ loginRateLimit: limiter }).exchange();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true });
  });

  test("a failed exchange does not refund its reservation", async () => {
    const { limiter, calls } = recordingLimiter({ reserving: true });
    const { exchange } = exchangeApp({ loginRateLimit: limiter }, REJECTED);
    expect(await answerOf(await exchange())).toBe("422 invalid_credentials");
    expect(calls).toEqual([`reserve ${KEY}`]);
  });

  test("a rejected reservation is 429 and never reaches the dispatcher", async () => {
    const { limiter } = recordingLimiter({ reserving: true, allowed: false });
    const { exchange, writes } = exchangeApp({ loginRateLimit: limiter });
    expect(await answerOf(await exchange())).toBe("429 rate_limited");
    expect(writes).toEqual([]);
  });

  test("a check-only login limiter is the default and is counted once", async () => {
    const { limiter, calls } = recordingLimiter();
    expect((await exchangeApp({ loginRateLimit: limiter }).exchange()).status).toBe(200);
    expect(calls).toEqual([`check ${KEY}`]);
  });

  test("an own limiter is asked instead of the login limiter, null asks neither", async () => {
    const login = recordingLimiter();
    const own = recordingLimiter();
    const limits = { loginRateLimit: login.limiter, sessionExchangeRateLimit: own.limiter };
    expect((await exchangeApp(limits).exchange()).status).toBe(200);
    expect(own.calls).toEqual([`check ${KEY}`]);
    const unlimited = exchangeApp({ ...limits, sessionExchangeRateLimit: null });
    expect((await unlimited.exchange()).status).toBe(200);
    expect(own.calls).toHaveLength(1);
    expect(login.calls).toEqual([]);
  });
});

describe("session-exchange next to MFA", () => {
  const withMfa = (sessionExchangeHandlers: Record<string, string>) => () =>
    exchangeApp({
      mfaVerifyHandler: "auth-mfa:write:verify",
      switchTenantMfaGateHandler: "auth-mfa:write:switch-gate",
      sessionExchangeHandlers,
    });

  test("starts with an exchange handler that gates MFA itself", () => {
    expect(withMfa({ "login-link": LOGIN_LINK })).not.toThrow();
  });

  test("refuses any other exchange handler, alone or next to it", () => {
    expect(withMfa({ apple: APPLE })).toThrow("would mint sessions without the second factor");
    expect(withMfa({ "login-link": LOGIN_LINK, apple: APPLE })).toThrow(
      /mfaVerifyHandler and sessionExchangeHandlers are both set/,
    );
  });
});
