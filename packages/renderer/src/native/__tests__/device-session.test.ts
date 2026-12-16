import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import {
  createRenewingFetch,
  type RenewOutcome,
  registerDeviceSession,
  renewDeviceSession,
  singleFlight,
  tokenClaimsOf,
  tokenNeedsRenewal,
} from "../device-session.ts";
import type { DeviceSession } from "../native-session.ts";

const NOW_MS = Date.UTC(2026, 11, 16, 12, 0, 0);
const USER = { id: "u-1", roles: ["Admin"] };
const DEVICE: DeviceSession = {
  sessionId: "sid-1",
  deviceSecret: "secret-1",
  user: USER,
  expiresAt: "2027-01-15T12:00:00.000Z",
};

function base64Url(text: string): string {
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function jwt(claims: Readonly<Record<string, unknown>>): string {
  return `${base64Url('{"alg":"HS256"}')}.${base64Url(JSON.stringify(claims))}.sig`;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("token claims", () => {
  test("reads the session id and the expiry without checking the signature", () => {
    const token = jwt({ jti: "sid-1", exp: NOW_MS / 1000 + 600 });
    expect(tokenClaimsOf(token)).toEqual({ sessionId: "sid-1", expiresAtMs: NOW_MS + 600_000 });
  });

  test("a token that is not a JWT has no claims", () => {
    expect(tokenClaimsOf("opaque")).toEqual({});
  });

  test("less than an hour left asks for a renewal, more does not", () => {
    expect(tokenNeedsRenewal(jwt({ exp: NOW_MS / 1000 + 59 * 60 }), NOW_MS)).toBe(true);
    expect(tokenNeedsRenewal(jwt({ exp: NOW_MS / 1000 + 61 * 60 }), NOW_MS)).toBe(false);
  });
});

describe("registerDeviceSession", () => {
  test("keeps the session id of the token and the secret of the answer", async () => {
    const seen: { url: string; authorization: string | null }[] = [];
    const send: FetchLike = async (url, init) => {
      seen.push({ url, authorization: new Headers(init?.headers).get("authorization") });
      return json(200, { isSuccess: true, deviceSecret: "secret-1", expiresAt: DEVICE.expiresAt });
    };
    const token = jwt({ jti: "sid-1" });
    const device = await registerDeviceSession({
      serverUrl: "http://srv",
      token,
      user: USER,
      send,
    });
    expect(device).toEqual(DEVICE);
    expect(seen).toEqual([
      { url: "http://srv/api/auth/session/device", authorization: `Bearer ${token}` },
    ]);
  });

  test("a server without the route leaves the session as it is", async () => {
    const send: FetchLike = async () => json(404, {});
    const token = jwt({ jti: "sid-1" });
    expect(
      await registerDeviceSession({ serverUrl: "http://srv", token, user: USER, send }),
    ).toBeUndefined();
  });
});

describe("renewDeviceSession", () => {
  test("a renewal brings the new token, the new secret and the current user", async () => {
    let body: unknown;
    const send: FetchLike = async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return json(200, {
        isSuccess: true,
        token: "token-2",
        deviceSecret: "secret-2",
        user: { id: "u-1", roles: ["Member"] },
      });
    };
    // The answer carries no name, so the stored one has to survive for a start without network.
    const named = { ...DEVICE, user: { ...USER, displayName: "Ada" } };
    const result = await renewDeviceSession({ serverUrl: "http://srv", device: named, send });
    expect(body).toEqual({ sessionId: "sid-1", deviceSecret: "secret-1" });
    expect(result).toEqual({
      kind: "renewed",
      token: "token-2",
      device: {
        ...DEVICE,
        deviceSecret: "secret-2",
        user: { id: "u-1", roles: ["Member"], displayName: "Ada" },
      },
    });
  });

  test("401 is a refusal", async () => {
    const send: FetchLike = async () => json(401, { error: "device_session_invalid" });
    expect(await renewDeviceSession({ serverUrl: "http://srv", device: DEVICE, send })).toEqual({
      kind: "refused",
    });
  });

  test("no network or a server error never counts as a refusal", async () => {
    const offline: FetchLike = async () => {
      throw new TypeError("Network request failed");
    };
    const failing: FetchLike = async () => json(503, {});
    for (const send of [offline, failing]) {
      expect(await renewDeviceSession({ serverUrl: "http://srv", device: DEVICE, send })).toEqual({
        kind: "unreachable",
      });
    }
  });
});

describe("createRenewingFetch", () => {
  const TOKEN_1 = jwt({ jti: "sid-1", exp: 1 });
  const TOKEN_2 = jwt({ jti: "sid-1", exp: 2 });

  test("a request is not repeated under the next person's sign-in", async () => {
    let token = TOKEN_1;
    let sent = 0;
    const fetchWithRenewal = createRenewingFetch({
      send: async () => {
        sent += 1;
        token = jwt({ jti: "sid-2", exp: 2 });
        return json(401, {});
      },
      getToken: () => token,
      renew: async () => "renewed",
    });
    expect((await fetchWithRenewal("http://srv/a")).status).toBe(401);
    expect(sent).toBe(1);
  });

  test("without a session nothing is sent", async () => {
    let sent = 0;
    const fetchWithRenewal = createRenewingFetch({
      send: async () => {
        sent += 1;
        return json(200, {});
      },
      getToken: () => undefined,
      renew: async () => "no-device-session",
    });
    await expect(fetchWithRenewal("http://srv/a")).rejects.toThrow(TypeError);
    expect(sent).toBe(0);
  });

  function serverAcceptingOnly(validToken: () => string): {
    readonly send: FetchLike;
    readonly sentTokens: string[];
  } {
    const sentTokens: string[] = [];
    const send: FetchLike = async (_url, init) => {
      const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
      sentTokens.push(token);
      return token === validToken() ? json(200, {}) : json(401, {});
    };
    return { send, sentTokens };
  }

  test("parallel refusals share one renewal and every request is repeated with the new token", async () => {
    let token = TOKEN_1;
    let renewals = 0;
    let finishRenewal: () => void = () => {};
    const renew = singleFlight(async (): Promise<RenewOutcome> => {
      renewals += 1;
      await new Promise<void>((resolve) => {
        finishRenewal = resolve;
      });
      token = TOKEN_2;
      return "renewed";
    });
    const server = serverAcceptingOnly(() => TOKEN_2);
    const withToken: FetchLike = (url, init) =>
      server.send(url, { ...init, headers: { authorization: `Bearer ${token}` } });
    const fetchWithRenewal = createRenewingFetch({ send: withToken, getToken: () => token, renew });

    const replies = Promise.all([
      fetchWithRenewal("http://srv/a"),
      fetchWithRenewal("http://srv/b"),
      fetchWithRenewal("http://srv/c"),
    ]);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishRenewal();
    const statuses = (await replies).map((reply) => reply.status);

    expect(renewals).toBe(1);
    expect(statuses).toEqual([200, 200, 200]);
    expect(server.sentTokens).toEqual([TOKEN_1, TOKEN_1, TOKEN_1, TOKEN_2, TOKEN_2, TOKEN_2]);
  });

  test("a request sent before a finished renewal is only repeated", async () => {
    let token = TOKEN_1;
    let renewals = 0;
    const send: FetchLike = async () => {
      // The renewal of another caller finishes while this request is under way.
      const status = token === TOKEN_1 ? 401 : 200;
      token = TOKEN_2;
      return json(status, {});
    };
    const fetchWithRenewal = createRenewingFetch({
      send,
      getToken: () => token,
      renew: async () => {
        renewals += 1;
        return "renewed";
      },
    });
    expect((await fetchWithRenewal("http://srv/a")).status).toBe(200);
    expect(renewals).toBe(0);
  });

  test("a refused renewal hands the 401 on, so the caller ends the session", async () => {
    const fetchWithRenewal = createRenewingFetch({
      send: async () => json(401, {}),
      getToken: () => TOKEN_1,
      renew: async () => "refused",
    });
    expect((await fetchWithRenewal("http://srv/a")).status).toBe(401);
  });

  test("a renewal without network fails like a network error and keeps the session", async () => {
    const fetchWithRenewal = createRenewingFetch({
      send: async () => json(401, {}),
      getToken: () => TOKEN_1,
      renew: async () => "unreachable",
    });
    await expect(fetchWithRenewal("http://srv/a")).rejects.toBeInstanceOf(TypeError);
  });
});
