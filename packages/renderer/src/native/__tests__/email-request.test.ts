import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import { requestByEmail } from "../email-request.ts";

type Call = { readonly url: string; readonly init: RequestInit | undefined };

function recordingFetch(
  status: number,
  headers: HeadersInit = {},
): { send: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const send: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response("{}", { status, headers });
  };
  return { send, calls };
}

describe("requestByEmail", () => {
  test("posts the trimmed email without cookies and with the locale to the route of the flow", async () => {
    const { send, calls } = recordingFetch(200);
    const outcome = await requestByEmail({
      serverUrl: "http://srv",
      flow: "reset-password",
      email: "  a@b.de ",
      locale: "de",
      fetch: send,
    });

    expect(outcome).toEqual({ kind: "sent" });
    const call = calls[0];
    expect(call?.url).toBe("http://srv/api/auth/request-password-reset");
    expect(call?.init?.method).toBe("POST");
    expect(call?.init?.credentials).toBe("omit");
    expect(new Headers(call?.init?.headers).get("x-locale")).toBe("de");
    expect(JSON.parse(String(call?.init?.body))).toEqual({ email: "a@b.de" });
  });

  test("each flow has its own route", async () => {
    const { send, calls } = recordingFetch(200);
    await requestByEmail({
      serverUrl: "http://srv",
      flow: "sign-up",
      email: "a@b.de",
      fetch: send,
    });
    await requestByEmail({
      serverUrl: "http://srv",
      flow: "unlock-account",
      email: "a@b.de",
      fetch: send,
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://srv/api/auth/signup-request",
      "http://srv/api/auth/request-account-unlock",
    ]);
  });

  test("429 keeps the wait the server names", async () => {
    const { send } = recordingFetch(429, { "retry-after": "42" });
    expect(
      await requestByEmail({
        serverUrl: "http://srv",
        flow: "sign-up",
        email: "a@b.de",
        fetch: send,
      }),
    ).toEqual({ kind: "rate-limited", retryAfterSeconds: 42 });
  });

  test("429 without a wait is rate-limited without seconds", async () => {
    const { send } = recordingFetch(429);
    expect(
      await requestByEmail({
        serverUrl: "http://srv",
        flow: "sign-up",
        email: "a@b.de",
        fetch: send,
      }),
    ).toEqual({ kind: "rate-limited" });
  });

  test("a server error is unexpected", async () => {
    const { send } = recordingFetch(500);
    expect(
      await requestByEmail({
        serverUrl: "http://srv",
        flow: "sign-up",
        email: "a@b.de",
        fetch: send,
      }),
    ).toEqual({ kind: "unexpected" });
  });

  test("a network failure is unexpected and does not throw", async () => {
    const send: FetchLike = async () => {
      throw new TypeError("network down");
    };
    expect(
      await requestByEmail({
        serverUrl: "http://srv",
        flow: "sign-up",
        email: "a@b.de",
        fetch: send,
      }),
    ).toEqual({ kind: "unexpected" });
  });
});
