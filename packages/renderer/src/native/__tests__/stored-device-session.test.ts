import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import type { DeviceSession } from "../native-session.ts";
import {
  clearStoredSession,
  restoreStoredSession,
  saveRenewedSession,
  saveStoredDeviceSession,
} from "../stored-session.ts";
import type { NativeSecureStorage } from "../system-controls.ts";

const SERVER = "https://srv.test";
const OTHER_SERVER = "https://other.test";
const TOKEN_KEY = "kumiko.session.https___srv.test";
const DEVICE_KEY = "kumiko.device.https___srv.test";
const NOW_MS = Date.UTC(2026, 11, 16, 8, 0, 0);
const STORED_USER = { id: "u-1", roles: ["Admin"], displayName: "Ada" };
const DEVICE: DeviceSession = {
  sessionId: "sid-1",
  deviceSecret: "secret-1",
  user: STORED_USER,
  expiresAt: "2027-01-15T08:00:00.000Z",
};

function base64Url(text: string): string {
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function jwtExpiringAt(expMs: number): string {
  return `${base64Url('{"alg":"HS256"}')}.${base64Url(JSON.stringify({ jti: "sid-1", exp: expMs / 1000 }))}.sig`;
}

const LIVE_TOKEN = jwtExpiringAt(NOW_MS + 4 * 60 * 60 * 1000);
const EXPIRED_TOKEN = jwtExpiringAt(NOW_MS - 60 * 1000);

function recordingStorage(initial: Record<string, string> = {}): {
  readonly entries: Map<string, string>;
  readonly writes: string[];
  readonly storage: NativeSecureStorage;
} {
  const entries = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    entries,
    writes,
    storage: {
      getItem: async (key) => entries.get(key),
      setItem: async (key, value) => {
        writes.push(key);
        entries.set(key, value);
      },
      removeItem: async (key) => {
        entries.delete(key);
      },
    },
  };
}

function storedWithDevice(token: string): ReturnType<typeof recordingStorage> {
  return recordingStorage({ [TOKEN_KEY]: token, [DEVICE_KEY]: JSON.stringify(DEVICE) });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

const offline: FetchLike = async () => {
  throw new TypeError("Network request failed");
};

describe("stored device session", () => {
  test("a renewal writes the secret before the token", async () => {
    const stored = recordingStorage();
    const renewed = { token: "token-2", device: { ...DEVICE, deviceSecret: "secret-2" } };
    const kept = await saveRenewedSession(stored.storage, SERVER, renewed, DEVICE);
    expect(kept.deviceSecret).toBe("secret-2");
    expect(stored.writes).toEqual([DEVICE_KEY, TOKEN_KEY]);
    expect(stored.entries.get(TOKEN_KEY)).toBe("token-2");
  });

  test("a locked keychain keeps the stored secret in use, so the next start is not taken for a copy", async () => {
    const stored = storedWithDevice(EXPIRED_TOKEN);
    const locked: NativeSecureStorage = {
      ...stored.storage,
      setItem: async () => {
        throw new Error("keychain locked");
      },
    };
    const sentSecrets: unknown[] = [];
    const send: FetchLike = async (_url, init) => {
      sentSecrets.push(JSON.parse(String(init?.body)).deviceSecret);
      return json(200, {
        isSuccess: true,
        token: LIVE_TOKEN,
        deviceSecret: `rotated-${sentSecrets.length}`,
        user: STORED_USER,
      });
    };

    const restored = await restoreStoredSession(locked, SERVER, send, () => NOW_MS);
    expect(restored).toMatchObject({
      kind: "restored",
      session: { token: LIVE_TOKEN },
      device: { deviceSecret: "secret-1" },
    });
    await restoreStoredSession(stored.storage, SERVER, send, () => NOW_MS);

    expect(sentSecrets).toEqual(["secret-1", "secret-1"]);
    expect(JSON.parse(stored.entries.get(DEVICE_KEY) ?? "{}").deviceSecret).toBe("rotated-2");
  });

  test("clearing removes token and secret of this server only", async () => {
    const stored = storedWithDevice(LIVE_TOKEN);
    await saveStoredDeviceSession(stored.storage, OTHER_SERVER, DEVICE);
    await clearStoredSession(stored.storage, SERVER);
    expect([...stored.entries.keys()]).toEqual(["kumiko.device.https___other.test"]);
  });

  test("without network the app opens from the stored user", async () => {
    const stored = storedWithDevice(LIVE_TOKEN);
    const restored = await restoreStoredSession(stored.storage, SERVER, offline, () => NOW_MS);
    expect(restored).toEqual({
      kind: "restored",
      session: { token: LIVE_TOKEN, user: STORED_USER },
      device: DEVICE,
      offline: true,
    });
  });

  test("a server that never answers opens the app from the stored user after the wait", async () => {
    const stored = storedWithDevice(LIVE_TOKEN);
    const waits: number[] = [];
    const restored = await restoreStoredSession(
      stored.storage,
      SERVER,
      () => new Promise<Response>(() => {}),
      () => NOW_MS,
      (run, ms) => {
        waits.push(ms);
        run();
        return () => {};
      },
    );
    expect(waits).toEqual([5_000]);
    expect(restored).toMatchObject({
      kind: "restored",
      offline: true,
      session: { token: LIVE_TOKEN, user: STORED_USER },
    });
    expect(stored.entries.get(TOKEN_KEY)).toBe(LIVE_TOKEN);
  });

  test("without network and without a device session the sign-in shows as before", async () => {
    const stored = recordingStorage({ [TOKEN_KEY]: LIVE_TOKEN });
    const restored = await restoreStoredSession(stored.storage, SERVER, offline, () => NOW_MS);
    expect(restored).toEqual({ kind: "none" });
    expect(stored.entries.get(TOKEN_KEY)).toBe(LIVE_TOKEN);
  });

  test("an expired token is renewed at start and the new pair is stored", async () => {
    const stored = storedWithDevice(EXPIRED_TOKEN);
    const urls: string[] = [];
    const send: FetchLike = async (url) => {
      urls.push(url);
      return json(200, {
        isSuccess: true,
        token: "token-2",
        deviceSecret: "secret-2",
        user: { id: "u-1", roles: ["Member"] },
      });
    };
    const restored = await restoreStoredSession(stored.storage, SERVER, send, () => NOW_MS);
    expect(urls).toEqual([`${SERVER}/api/auth/session/renew`]);
    expect(restored).toEqual({
      kind: "restored",
      session: { token: "token-2", user: { ...STORED_USER, roles: ["Member"] } },
      device: { ...DEVICE, deviceSecret: "secret-2", user: { ...STORED_USER, roles: ["Member"] } },
      offline: false,
    });
    expect(stored.writes).toEqual([DEVICE_KEY, TOKEN_KEY]);
  });

  test("after the session's absolute end the app stays shut, also without network", async () => {
    const afterEnd = Date.parse(DEVICE.expiresAt) + 1;
    for (const token of [EXPIRED_TOKEN, jwtExpiringAt(afterEnd + 60_000)]) {
      const stored = storedWithDevice(token);
      const restored = await restoreStoredSession(stored.storage, SERVER, offline, () => afterEnd);
      expect(restored).toEqual({ kind: "expired" });
      expect(stored.entries.size).toBe(0);
    }
  });

  test("an expired token without network still opens the app from the stored user", async () => {
    const stored = storedWithDevice(EXPIRED_TOKEN);
    const restored = await restoreStoredSession(stored.storage, SERVER, offline, () => NOW_MS);
    expect(restored.kind).toBe("restored");
    expect(stored.entries.get(DEVICE_KEY)).toBe(JSON.stringify(DEVICE));
  });

  test("a server error at renewal keeps the session", async () => {
    const stored = storedWithDevice(EXPIRED_TOKEN);
    const restored = await restoreStoredSession(
      stored.storage,
      SERVER,
      async () => json(503, {}),
      () => NOW_MS,
    );
    expect(restored.kind).toBe("restored");
    expect(stored.entries.size).toBe(2);
  });

  test("a refused renewal ends the session and deletes both entries", async () => {
    const stored = storedWithDevice(EXPIRED_TOKEN);
    const restored = await restoreStoredSession(
      stored.storage,
      SERVER,
      async () => json(401, { error: "device_session_invalid" }),
      () => NOW_MS,
    );
    expect(restored).toEqual({ kind: "expired" });
    expect(stored.entries.size).toBe(0);
  });

  test("a server answer refreshes the stored user and roles", async () => {
    const stored = storedWithDevice(LIVE_TOKEN);
    const send: FetchLike = async () =>
      json(200, { isSuccess: true, user: { id: "u-1", roles: ["Member"] } });
    const restored = await restoreStoredSession(stored.storage, SERVER, send, () => NOW_MS);
    expect(restored).toEqual({
      kind: "restored",
      session: { token: LIVE_TOKEN, user: { id: "u-1", roles: ["Member"] } },
      device: { ...DEVICE, user: { id: "u-1", roles: ["Member"] } },
      offline: false,
    });
    expect(JSON.parse(stored.entries.get(DEVICE_KEY) ?? "{}").user).toEqual({
      id: "u-1",
      roles: ["Member"],
    });
  });
});
