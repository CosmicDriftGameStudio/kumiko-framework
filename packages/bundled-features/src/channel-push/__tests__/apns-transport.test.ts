import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import {
  createServer,
  type Http2Server,
  type Http2Session,
  type IncomingHttpHeaders,
} from "node:http2";
import type { AddressInfo } from "node:net";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { createApnsPushTransport } from "../apns-transport.ts";
import { DEVICE_NOT_REGISTERED_CODE, type PushMessage, PushPermanentError } from "../types.ts";

const DEVICE_TOKEN = "ab".repeat(32);
const MESSAGE: PushMessage = {
  token: DEVICE_TOKEN,
  title: "Alarm",
  body: "api is down",
  data: { screen: "incident", id: "42" },
};

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PRIVATE_KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

type Seen = { headers: IncomingHttpHeaders; body: string };
type Reply = { status: number; body?: unknown };

const servers: Http2Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function startServer(replies: Reply[]) {
  const seen: Seen[] = [];
  const sessions: Http2Session[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += String(chunk);
    });
    req.on("end", () => {
      seen.push({ headers: req.headers, body });
      const reply = replies.shift() ?? { status: 200 };
      // Status 0 stands for a connection that went silent: the request arrives, no answer ever comes.
      if (reply.status === 0) return;
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.body === undefined ? "" : JSON.stringify(reply.body));
    });
  });
  server.on("session", (session) => {
    sessions.push(session);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return {
    seen,
    authority: `http://127.0.0.1:${port}`,
    sessionCount: () => sessions.length,
    sessions,
  };
}

function transportFor(
  authority: string,
  extra?: Partial<Parameters<typeof createApnsPushTransport>[0]>,
) {
  return createApnsPushTransport({
    teamId: "TEAM123456",
    keyId: "KEY1234567",
    privateKey: PRIVATE_KEY_PEM,
    topic: "com.example.app",
    authority,
    log: { warn: () => {} },
    ...extra,
  });
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (err: unknown) => err,
  );
}

describe("apns transport", () => {
  test("a collapse key goes out as apns-collapse-id, without one the header is absent", async () => {
    const { seen, authority } = await startServer([{ status: 200 }, { status: 200 }]);
    const transport = transportFor(authority);
    const collapseKey = "c".repeat(32);
    await transport.send({ ...MESSAGE, collapseKey });
    await transport.send(MESSAGE);
    expect(seen[0]?.headers["apns-collapse-id"]).toBe(collapseKey);
    expect(seen[1]?.headers["apns-collapse-id"]).toBeUndefined();
  });

  test("posts the alert with topic, push type, priority, expiry and a signed provider token", async () => {
    const { seen, authority } = await startServer([{ status: 200 }]);
    const transport = transportFor(authority, {
      presentation: () => ({ sound: "default", interruptionLevel: "time-sensitive" }),
    });
    await transport.send(MESSAGE);

    const [request] = seen;
    expect(request?.headers[":path"]).toBe(`/3/device/${DEVICE_TOKEN}`);
    expect(request?.headers["apns-topic"]).toBe("com.example.app");
    expect(request?.headers["apns-push-type"]).toBe("alert");
    expect(request?.headers["apns-priority"]).toBe("10");
    const expiresIn = Number(request?.headers["apns-expiration"]) - Date.now() / 1000;
    expect(expiresIn).toBeGreaterThan(3500);
    expect(expiresIn).toBeLessThan(3700);
    const jwt = String(request?.headers["authorization"]).replace("bearer ", "");
    expect(decodeProtectedHeader(jwt)).toMatchObject({ alg: "ES256", kid: "KEY1234567" });
    expect(decodeJwt(jwt).iss).toBe("TEAM123456");
    expect(JSON.parse(request?.body ?? "{}")).toEqual({
      aps: {
        alert: { title: "Alarm", body: "api is down" },
        sound: "default",
        "interruption-level": "time-sensitive",
      },
      body: { screen: "incident", id: "42" },
    });
  });

  test("without presentation there is no sound, and priority normal sends priority 5", async () => {
    const { seen, authority } = await startServer([{ status: 200 }, { status: 200 }]);
    await transportFor(authority).send(MESSAGE);
    expect(JSON.parse(seen[0]?.body ?? "{}").aps).toEqual({
      alert: { title: "Alarm", body: "api is down" },
    });
    await transportFor(authority, { presentation: () => ({ priority: "normal" }) }).send(MESSAGE);
    expect(seen[1]?.headers["apns-priority"]).toBe("5");
  });

  test("a message with sound rings with time-sensitive priority and expires after its time to live", async () => {
    const { seen, authority } = await startServer([{ status: 200 }]);
    const transport = transportFor(authority, {
      presentation: () => ({ priority: "normal", channelId: "alarm" }),
    });
    await transport.send({ ...MESSAGE, sound: true, timeToLiveSeconds: 600 });

    const [request] = seen;
    expect(request?.headers["apns-priority"]).toBe("10");
    const expiresIn = Number(request?.headers["apns-expiration"]) - Date.now() / 1000;
    expect(expiresIn).toBeGreaterThan(550);
    expect(expiresIn).toBeLessThan(650);
    expect(JSON.parse(request?.body ?? "{}").aps).toEqual({
      alert: { title: "Alarm", body: "api is down" },
      sound: "default",
      "interruption-level": "time-sensitive",
    });
  });

  test("a message without sound drops the sound and the interruption level the presentation chose", async () => {
    const { seen, authority } = await startServer([{ status: 200 }]);
    const transport = transportFor(authority, {
      presentation: () => ({ sound: "default", interruptionLevel: "time-sensitive" }),
    });
    await transport.send({ ...MESSAGE, sound: false });

    expect(JSON.parse(seen[0]?.body ?? "{}").aps).toEqual({
      alert: { title: "Alarm", body: "api is down" },
    });
  });

  test("a message without a catalog entry keeps the presentation and the one hour expiry", async () => {
    const { seen, authority } = await startServer([{ status: 200 }]);
    const transport = transportFor(authority, {
      presentation: () => ({ sound: "default", interruptionLevel: "time-sensitive" }),
    });
    await transport.send(MESSAGE);

    const expiresIn = Number(seen[0]?.headers["apns-expiration"]) - Date.now() / 1000;
    expect(expiresIn).toBeGreaterThan(3500);
    expect(JSON.parse(seen[0]?.body ?? "{}").aps.sound).toBe("default");
  });

  test("one connection serves several sends and the provider token is reused", async () => {
    const { seen, authority, sessionCount } = await startServer([]);
    const transport = transportFor(authority);
    await transport.send(MESSAGE);
    await transport.send(MESSAGE);
    expect(sessionCount()).toBe(1);
    expect(seen[1]?.headers["authorization"]).toBe(seen[0]?.headers["authorization"]);
  });

  test("a new connection is built after the server dropped the old one", async () => {
    const { authority, sessionCount, sessions } = await startServer([]);
    const transport = transportFor(authority);
    await transport.send(MESSAGE);
    for (const session of sessions) session.destroy();
    await Bun.sleep(20);
    await transport.send(MESSAGE);
    expect(sessionCount()).toBe(2);
  });

  test("a request the server never answers drops the connection, so the retry uses a new one", async () => {
    const { seen, authority, sessionCount } = await startServer([{ status: 0 }, { status: 200 }]);
    const transport = transportFor(authority, { requestTimeoutMs: 200 });
    const failure = await failureOf(transport.send(MESSAGE));
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(PushPermanentError);
    await transport.send(MESSAGE);
    expect(seen).toHaveLength(2);
    expect(sessionCount()).toBe(2);
  });

  test("410 Unregistered and ExpiredToken mean the device is gone", async () => {
    for (const reason of ["Unregistered", "ExpiredToken"]) {
      const { authority } = await startServer([{ status: 410, body: { reason } }]);
      const failure = await failureOf(transportFor(authority).send(MESSAGE));
      expect(failure).toBeInstanceOf(PushPermanentError);
      expect((failure as Error).message).toBe(DEVICE_NOT_REGISTERED_CODE);
    }
  });

  test("a wrong environment (BadDeviceToken, DeviceTokenNotForTopic) is permanent but never says the device is gone", async () => {
    for (const reason of ["BadDeviceToken", "DeviceTokenNotForTopic"]) {
      const { authority } = await startServer([{ status: 400, body: { reason } }]);
      const failure = await failureOf(transportFor(authority).send(MESSAGE));
      expect(failure).toBeInstanceOf(PushPermanentError);
      expect((failure as Error).message).toBe(reason);
      expect((failure as Error).message).not.toBe(DEVICE_NOT_REGISTERED_CODE);
    }
  });

  test("ExpiredProviderToken renews the token and tries exactly once more", async () => {
    const { seen, authority } = await startServer([
      { status: 403, body: { reason: "ExpiredProviderToken" } },
      { status: 200 },
    ]);
    await transportFor(authority).send(MESSAGE);
    expect(seen).toHaveLength(2);

    const again = await startServer([
      { status: 403, body: { reason: "ExpiredProviderToken" } },
      { status: 403, body: { reason: "ExpiredProviderToken" } },
      { status: 200 },
    ]);
    const failure = await failureOf(transportFor(again.authority).send(MESSAGE));
    expect(failure).toBeInstanceOf(PushPermanentError);
    expect(again.seen).toHaveLength(2);
  });

  test("other 400, 403 and 413 are permanent, 429 and 5xx stay retryable with fixed texts", async () => {
    for (const status of [400, 403, 413]) {
      const { authority } = await startServer([
        { status, body: { reason: "secret provider text" } },
      ]);
      const failure = await failureOf(transportFor(authority).send(MESSAGE));
      expect(failure).toBeInstanceOf(PushPermanentError);
      expect((failure as Error).message).not.toContain("secret");
    }
    for (const status of [429, 500, 503]) {
      const { authority } = await startServer([{ status, body: { reason: "TooManyRequests" } }]);
      const failure = await failureOf(transportFor(authority).send(MESSAGE));
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(PushPermanentError);
    }
  });

  test("a token that is not hex is refused before any request and never echoed", async () => {
    const { seen, authority } = await startServer([]);
    const hostile = "../../3/device/zz?x=1";
    const failure = await failureOf(transportFor(authority).send({ ...MESSAGE, token: hostile }));
    expect(failure).toBeInstanceOf(PushPermanentError);
    expect((failure as Error).message).not.toContain("zz");
    expect(seen).toHaveLength(0);
  });

  test("a network failure is retryable and its text carries no token", async () => {
    const { authority } = await startServer([]);
    for (const server of servers.splice(0)) server.close();
    const failure = await failureOf(transportFor(authority).send(MESSAGE));
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(PushPermanentError);
    expect((failure as Error).message).not.toContain(DEVICE_TOKEN);
  });

  test("empty credentials throw when creating, an unreadable key at the first send, both without content", async () => {
    expect(() => transportFor("http://127.0.0.1:1", { privateKey: "" })).toThrow(
      "apns_credentials_invalid",
    );
    expect(() => transportFor("http://127.0.0.1:1", { teamId: "" })).toThrow(
      "apns_credentials_invalid",
    );
    const { authority } = await startServer([]);
    const failure = await failureOf(
      transportFor(authority, { privateKey: "not-a-key-SECRET" }).send(MESSAGE),
    );
    expect(failure).toBeInstanceOf(PushPermanentError);
    expect((failure as Error).message).toBe("ApnsPrivateKeyInvalid");
  });

  test("parallel sends share one provider token and a joint rejection renews it once", async () => {
    const parallel = 4;
    const { seen, authority } = await startServer([]);
    const transport = transportFor(authority);
    await Promise.all(Array.from({ length: parallel }, () => transport.send(MESSAGE)));
    expect(new Set(seen.map((request) => request.headers["authorization"])).size).toBe(1);

    const expired = await startServer(
      Array.from({ length: parallel }, () => ({
        status: 403,
        body: { reason: "ExpiredProviderToken" },
      })),
    );
    const rejected = transportFor(expired.authority);
    await Promise.all(Array.from({ length: parallel }, () => rejected.send(MESSAGE)));
    expect(new Set(expired.seen.map((request) => request.headers["authorization"])).size).toBe(2);
  });
});
