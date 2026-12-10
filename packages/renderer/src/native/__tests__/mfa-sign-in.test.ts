import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import { type MfaVerifyOutcome, mfaVerifyMessage, verifyMfaCode } from "../mfa-sign-in.ts";

type Call = { readonly url: string; readonly init: RequestInit | undefined };

function reply(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): { send: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const send: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { status, headers: new Headers(headers), json: async () => body } as unknown as Response;
  };
  return { send, calls };
}

const base = { serverUrl: "http://srv", challengeToken: "c-1", code: " 123 456 " };

describe("verifyMfaCode", () => {
  test("posts challenge and the code without spaces without cookies and returns the session", async () => {
    const { send, calls } = reply(200, {
      isSuccess: true,
      token: "t-1",
      user: { id: "u-1", roles: ["Admin"] },
    });
    const outcome = await verifyMfaCode({ ...base, locale: "de", send });
    expect(outcome).toEqual({
      kind: "signed-in",
      session: { token: "t-1", user: { id: "u-1", roles: ["Admin"] } },
    });
    expect(calls[0]?.url).toBe("http://srv/api/auth/mfa/verify");
    expect(calls[0]?.init?.credentials).toBe("omit");
    expect(new Headers(calls[0]?.init?.headers).get("x-locale")).toBe("de");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      challengeToken: "c-1",
      code: "123456",
    });
  });

  test.each<[string, MfaVerifyOutcome["kind"]]>([
    ["invalid_totp_code", "wrong-code"],
    ["invalid_recovery_code", "wrong-code"],
    ["invalid_email_code", "wrong-code"],
    ["invalid_body", "wrong-code"],
    ["email_code_expired", "challenge-expired"],
    ["invalid_challenge_token", "challenge-expired"],
    ["too_many_attempts", "too-many-attempts"],
    ["something_new", "unexpected"],
  ])("the reason %s reads as %s", async (reason, kind) => {
    const { send } = reply(401, { isSuccess: false, error: reason });
    expect((await verifyMfaCode({ ...base, send })).kind).toBe(kind);
  });

  test("a structured error reads by its details", async () => {
    const { send } = reply(401, {
      isSuccess: false,
      error: { code: "unauthorized", details: { reason: "invalid_totp_code" } },
    });
    expect((await verifyMfaCode({ ...base, send })).kind).toBe("wrong-code");
  });

  test("429 keeps the wait from Retry-After", async () => {
    const { send } = reply(429, null, { "retry-after": "45" });
    expect(await verifyMfaCode({ ...base, send })).toEqual({
      kind: "rate-limited",
      retryAfterSeconds: 45,
    });
  });

  test("a failing network is unexpected, not thrown", async () => {
    const send: FetchLike = async () => {
      throw new Error("offline");
    };
    expect(await verifyMfaCode({ ...base, send })).toEqual({ kind: "unexpected" });
  });

  test("a success without a token is unexpected", async () => {
    const { send } = reply(200, { isSuccess: true });
    expect(await verifyMfaCode({ ...base, send })).toEqual({ kind: "unexpected" });
  });
});

describe("mfaVerifyMessage", () => {
  const t = (key: string, params?: Readonly<Record<string, unknown>>): string =>
    `${key}${params === undefined ? "" : JSON.stringify(params)}`;

  test("a rate limit names the wait, otherwise the plain key", () => {
    expect(mfaVerifyMessage({ kind: "rate-limited", retryAfterSeconds: 9 }, t)).toBe(
      'kumiko.native.signIn.rateLimitedRetry{"seconds":9}',
    );
    expect(mfaVerifyMessage({ kind: "rate-limited" }, t)).toBe("kumiko.native.signIn.rateLimited");
    expect(mfaVerifyMessage({ kind: "wrong-code" }, t)).toBe("kumiko.native.mfa.wrongCode");
  });
});
