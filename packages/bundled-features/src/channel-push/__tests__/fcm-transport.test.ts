import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { decodeJwt } from "jose";
import { createFcmPushTransport } from "../fcm-transport.ts";
import { DEVICE_NOT_REGISTERED_CODE, type PushMessage, PushPermanentError } from "../types.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE_KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const DEVICE_TOKEN = "fcm-device-token-SECRET";
const MESSAGE: PushMessage = {
  token: DEVICE_TOKEN,
  title: "Alarm",
  body: "api is down",
  data: { screen: "incident", count: 3 },
};

type Call = { url: string; headers: Record<string, string>; body: string };
type Route = (call: Call) => Response;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const tokenReply = (token = "access-1") => jsonResponse({ access_token: token, expires_in: 3600 });

function setup(route: Route, extra?: Partial<Parameters<typeof createFcmPushTransport>[0]>) {
  const calls: Call[] = [];
  const warnings: string[] = [];
  let clock = 1_000_000_000_000;
  const transport = createFcmPushTransport({
    projectId: "demo-project",
    clientEmail: "svc@demo-project.iam.gserviceaccount.com",
    privateKey: PRIVATE_KEY_PEM,
    log: { warn: (m) => warnings.push(m) },
    now: () => clock,
    fetch: async (url, init) => {
      const call = {
        url,
        headers: init.headers as Record<string, string>,
        body: String(init.body),
      };
      calls.push(call);
      return route(call);
    },
    ...extra,
  });
  return { transport, calls, warnings, advance: (ms: number) => (clock += ms) };
}

const isTokenCall = (call: Call) => call.url.includes("oauth2.googleapis.com");
const sendCalls = (calls: Call[]) => calls.filter((call) => !isTokenCall(call));

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (err: unknown) => err,
  );
}

describe("fcm transport", () => {
  test("a collapse key becomes the notification tag, without one there is no tag", async () => {
    const { transport, calls } = setup((call) =>
      isTokenCall(call) ? tokenReply() : jsonResponse({}),
    );
    const collapseKey = "c".repeat(32);
    await transport.send({ ...MESSAGE, collapseKey });
    await transport.send(MESSAGE);
    const [withKey, withoutKey] = sendCalls(calls).map((call) => JSON.parse(call.body));
    expect(withKey.message.android.notification).toEqual({ tag: collapseKey });
    expect(withoutKey.message.android.notification).toBeUndefined();
  });

  test("sends the notification with string data, high priority, channel and sound", async () => {
    const { transport, calls } = setup(
      (call) => (isTokenCall(call) ? tokenReply() : jsonResponse({})),
      { presentation: () => ({ sound: "default", priority: "high", channelId: "alarm" }) },
    );
    await transport.send(MESSAGE);
    expect(calls[0]?.url).toBe("https://oauth2.googleapis.com/token");
    const assertion = new URLSearchParams(calls[0]?.body).get("assertion") ?? "";
    expect(decodeJwt(assertion)).toMatchObject({
      iss: "svc@demo-project.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
    });
    expect(calls[1]?.url).toBe("https://fcm.googleapis.com/v1/projects/demo-project/messages:send");
    expect(calls[1]?.headers["Authorization"]).toBe("Bearer access-1");
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({
      message: {
        token: DEVICE_TOKEN,
        notification: { title: "Alarm", body: "api is down" },
        data: { screen: "incident", count: "3" },
        android: {
          priority: "HIGH",
          ttl: "3600s",
          notification: { channel_id: "alarm", sound: "default" },
        },
      },
    });
  });

  test("a message with sound rings with high priority and expires after its time to live", async () => {
    const { transport, calls } = setup(
      (call) => (isTokenCall(call) ? tokenReply() : jsonResponse({})),
      { presentation: () => ({ priority: "normal", channelId: "alarm" }) },
    );
    await transport.send({ ...MESSAGE, sound: true, timeToLiveSeconds: 600 });
    expect(JSON.parse(calls[1]?.body ?? "{}").message.android).toEqual({
      priority: "HIGH",
      ttl: "600s",
      notification: { channel_id: "alarm", sound: "default" },
    });
  });

  test("a message without sound drops the sound the presentation chose and keeps the channel", async () => {
    const { transport, calls } = setup(
      (call) => (isTokenCall(call) ? tokenReply() : jsonResponse({})),
      { presentation: () => ({ sound: "default", priority: "high", channelId: "notices" }) },
    );
    await transport.send({ ...MESSAGE, sound: false });
    expect(JSON.parse(calls[1]?.body ?? "{}").message.android).toEqual({
      priority: "HIGH",
      ttl: "3600s",
      notification: { channel_id: "notices" },
    });
  });

  test("priority normal sends NORMAL and no presentation leaves out the notification options", async () => {
    const { transport, calls } = setup(
      (call) => (isTokenCall(call) ? tokenReply() : jsonResponse({})),
      {
        presentation: () => ({ priority: "normal" }),
      },
    );
    await transport.send(MESSAGE);
    const sent = JSON.parse(calls[1]?.body ?? "{}");
    expect(sent.message.android).toEqual({ priority: "NORMAL", ttl: "3600s" });
  });

  test("the access token is reused, shared by parallel sends and renewed before it expires", async () => {
    const { transport, calls, advance } = setup((call) =>
      isTokenCall(call) ? tokenReply() : jsonResponse({}),
    );
    await Promise.all([transport.send(MESSAGE), transport.send(MESSAGE), transport.send(MESSAGE)]);
    await transport.send(MESSAGE);
    expect(calls.filter(isTokenCall)).toHaveLength(1);
    advance(3_600_000);
    await transport.send(MESSAGE);
    expect(calls.filter(isTokenCall)).toHaveLength(2);
  });

  test("UNREGISTERED removes the device, a bare 404 or INVALID_ARGUMENT does not", async () => {
    const unregistered = setup((call) =>
      isTokenCall(call)
        ? tokenReply()
        : jsonResponse(
            { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } },
            404,
          ),
    );
    const gone = await failureOf(unregistered.transport.send(MESSAGE));
    expect(gone).toBeInstanceOf(PushPermanentError);
    expect((gone as Error).message).toBe(DEVICE_NOT_REGISTERED_CODE);

    for (const reply of [
      jsonResponse({ error: { status: "INVALID_ARGUMENT" } }, 400),
      jsonResponse({ error: { status: "NOT_FOUND" } }, 404),
      jsonResponse({ error: { details: [{ errorCode: "SENDER_ID_MISMATCH" }] } }, 403),
    ]) {
      const { transport } = setup((call) => (isTokenCall(call) ? tokenReply() : reply.clone()));
      const failure = await failureOf(transport.send(MESSAGE));
      expect(failure).toBeInstanceOf(PushPermanentError);
      expect((failure as Error).message).not.toBe(DEVICE_NOT_REGISTERED_CODE);
    }
  });

  test("401 renews the access token and tries exactly once more", async () => {
    let tokens = 0;
    const { transport, calls } = setup((call) => {
      if (isTokenCall(call)) return tokenReply(`access-${++tokens}`);
      return call.headers["Authorization"] === "Bearer access-1"
        ? jsonResponse({}, 401)
        : jsonResponse({});
    });
    await transport.send(MESSAGE);
    expect(sendCalls(calls)).toHaveLength(2);

    const stuck = setup((call) => (isTokenCall(call) ? tokenReply() : jsonResponse({}, 401)));
    const failure = await failureOf(stuck.transport.send(MESSAGE));
    expect(failure).toBeInstanceOf(PushPermanentError);
    expect(sendCalls(stuck.calls)).toHaveLength(2);
  });

  test("a 401 response body is released before the retry", async () => {
    let cancelled = false;
    let tokens = 0;
    const { transport } = setup((call) => {
      if (isTokenCall(call)) return tokenReply(`access-${++tokens}`);
      if (call.headers["Authorization"] !== "Bearer access-1") return jsonResponse({});
      const body = new ReadableStream({
        cancel() {
          cancelled = true;
        },
      });
      return new Response(body, { status: 401 });
    });
    await transport.send(MESSAGE);
    expect(cancelled).toBe(true);
  });

  test("data keys FCM reserves are dropped and logged, the rest still goes out", async () => {
    const { transport, calls, warnings } = setup((call) =>
      isTokenCall(call) ? tokenReply() : jsonResponse({}),
    );
    await transport.send({
      ...MESSAGE,
      data: {
        from: "x",
        "google.a": 1,
        "gcm.b": 2,
        message_type: "m",
        notification: "n",
        screen: "home",
      },
    });
    expect(JSON.parse(sendCalls(calls)[0]?.body ?? "{}").message.data).toEqual({ screen: "home" });
    expect(warnings).toContain("push.fcm data_key_reserved");
  });

  test("429, 5xx and a network failure are retryable, rejected credentials are permanent", async () => {
    for (const status of [429, 500, 503]) {
      const { transport } = setup((call) =>
        isTokenCall(call)
          ? tokenReply()
          : jsonResponse({ error: { message: DEVICE_TOKEN } }, status),
      );
      const failure = await failureOf(transport.send(MESSAGE));
      expect(failure).not.toBeInstanceOf(PushPermanentError);
      expect((failure as Error).message).not.toContain("SECRET");
    }
    const offline = setup(() => {
      throw new Error(`connect failed for ${DEVICE_TOKEN}`);
    });
    const failure = await failureOf(offline.transport.send(MESSAGE));
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(PushPermanentError);
    expect((failure as Error).message).not.toContain("SECRET");
    expect(offline.warnings.join("\n")).not.toContain("SECRET");

    const rejected = setup(() => jsonResponse({ error: "invalid_grant" }, 400));
    expect(await failureOf(rejected.transport.send(MESSAGE))).toBeInstanceOf(PushPermanentError);
    const outage = setup(() => jsonResponse({}, 503));
    const outageFailure = await failureOf(outage.transport.send(MESSAGE));
    expect(outageFailure).not.toBeInstanceOf(PushPermanentError);
  });

  test("empty credentials throw when creating, an unreadable key at the first send, without content", async () => {
    expect(() => setup(() => tokenReply(), { privateKey: "" })).toThrow("fcm_credentials_invalid");
    expect(() => setup(() => tokenReply(), { projectId: "" })).toThrow("fcm_credentials_invalid");
    const { transport } = setup(() => tokenReply(), { privateKey: "garbage-SECRET-key" });
    const failure = await failureOf(transport.send(MESSAGE));
    expect(failure).toBeInstanceOf(PushPermanentError);
    expect((failure as Error).message).toBe("FcmPrivateKeyInvalid");
  });

  test("parallel sends rejected with 401 renew the access token only once", async () => {
    let tokens = 0;
    const { transport, calls } = setup((call) => {
      if (isTokenCall(call)) return tokenReply(`access-${++tokens}`);
      return call.headers["Authorization"] === "Bearer access-1"
        ? jsonResponse({}, 401)
        : jsonResponse({});
    });
    await Promise.all([1, 2, 3, 4].map(() => transport.send(MESSAGE)));
    expect(calls.filter(isTokenCall)).toHaveLength(2);
  });
});
