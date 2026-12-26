import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import { interpretSignInReply, signIn, signInMessage, signInMessageKey } from "../sign-in.ts";

type Call = { readonly url: string; readonly init: RequestInit | undefined };

function recordingFetch(status: number, body: unknown): { send: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const send: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { status, headers: new Headers(), json: async () => body } as unknown as Response;
  };
  return { send, calls };
}

describe("interpretSignInReply", () => {
  test("a successful reply carries token, user roles and tenant", () => {
    expect(
      interpretSignInReply(200, {
        isSuccess: true,
        token: "t-1",
        user: { id: "u-1", tenantId: "x", roles: ["Admin", "TenantAdmin"] },
      }),
    ).toEqual({
      kind: "signed-in",
      session: {
        token: "t-1",
        user: { id: "u-1", roles: ["Admin", "TenantAdmin"], tenantId: "x" },
      },
    });
  });

  test("name and email the server sends are kept", () => {
    const outcome = interpretSignInReply(200, {
      isSuccess: true,
      token: "t",
      user: { id: "u", roles: [], displayName: "Ada Lovelace", email: "ada@example.test" },
    });
    expect(outcome).toEqual({
      kind: "signed-in",
      session: {
        token: "t",
        user: { id: "u", roles: [], displayName: "Ada Lovelace", email: "ada@example.test" },
      },
    });
  });

  test("401 is wrong credentials", () => {
    expect(interpretSignInReply(401, null)).toEqual({ kind: "wrong-credentials" });
  });

  test("a reply without roles is unexpected", () => {
    expect(interpretSignInReply(200, { isSuccess: true, token: "t", user: { id: "u" } })).toEqual({
      kind: "unexpected",
    });
  });

  test("a second factor is asked for with the challenge from the answer", () => {
    expect(
      interpretSignInReply(200, { isSuccess: true, mfaRequired: true, challengeToken: "c-1" }),
    ).toEqual({ kind: "mfa-required", challengeToken: "c-1" });
  });

  test("a second factor without a challenge is unexpected", () => {
    expect(interpretSignInReply(200, { isSuccess: true, mfaRequired: true })).toEqual({
      kind: "unexpected",
    });
  });

  test("a missing second factor is reported without a token", () => {
    expect(
      interpretSignInReply(200, {
        isSuccess: true,
        mfaSetupRequired: true,
        preauthSetupToken: "never-kept",
      }),
    ).toEqual({ kind: "mfa-setup-required" });
  });

  test("a rate limit keeps the wait the server names", () => {
    expect(interpretSignInReply(429, null, 30)).toEqual({
      kind: "rate-limited",
      retryAfterSeconds: 30,
    });
    expect(interpretSignInReply(429, null)).toEqual({ kind: "rate-limited" });
  });

  test("every failure has its own message key", () => {
    const keys = [
      { kind: "wrong-credentials" },
      { kind: "no-membership" },
      { kind: "account-locked" },
      { kind: "rate-limited" },
      { kind: "unexpected" },
    ] as const;
    expect(new Set(keys.map(signInMessageKey)).size).toBe(keys.length);
  });
});

describe("signIn", () => {
  test("posts the trimmed email without cookies and with the locale", async () => {
    const { send, calls } = recordingFetch(200, {
      isSuccess: true,
      token: "t",
      user: { id: "u", roles: [] },
    });
    const outcome = await signIn({
      serverUrl: "http://srv",
      email: "  a@b.de ",
      password: "pw",
      locale: "de",
      send,
    });

    expect(outcome.kind).toBe("signed-in");
    const call = calls[0];
    expect(call?.url).toBe("http://srv/api/auth/login");
    expect(call?.init?.method).toBe("POST");
    expect(call?.init?.credentials).toBe("omit");
    expect(new Headers(call?.init?.headers).get("x-locale")).toBe("de");
    expect(JSON.parse(String(call?.init?.body))).toEqual({ email: "a@b.de", password: "pw" });
  });

  test("the typed email stands in when the server names none", async () => {
    const { send } = recordingFetch(200, {
      isSuccess: true,
      token: "t",
      user: { id: "u", roles: [] },
    });
    const outcome = await signIn({
      serverUrl: "http://srv",
      email: " a@b.de ",
      password: "pw",
      send,
    });
    expect(outcome).toEqual({
      kind: "signed-in",
      session: { token: "t", user: { id: "u", roles: [], email: "a@b.de" } },
    });
  });

  test("a network error is unexpected, not a throw", async () => {
    const send: FetchLike = async () => {
      throw new Error("offline");
    };
    expect(await signIn({ serverUrl: "http://srv", email: "a", password: "b", send })).toEqual({
      kind: "unexpected",
    });
  });
});

describe("a locked account", () => {
  const locked = (details: unknown) => ({
    isSuccess: false,
    error: { i18nKey: "auth.errors.accountLocked", details },
  });

  test("is recognised by the response key, with the wait when the server names it", () => {
    expect(interpretSignInReply(422, locked({ retryAfterSeconds: 90 }))).toEqual({
      kind: "account-locked",
      retryAfterSeconds: 90,
    });
    expect(interpretSignInReply(422, locked(undefined))).toEqual({ kind: "account-locked" });
  });

  test("the message rounds the wait up to whole minutes", () => {
    const seen: unknown[] = [];
    signInMessage({ kind: "account-locked", retryAfterSeconds: 90 }, (key, params) => {
      seen.push(key, params);
      return key;
    });
    expect(seen).toEqual(["kumiko.native.signIn.accountLockedRetry", { minutes: 2 }]);
  });
});
