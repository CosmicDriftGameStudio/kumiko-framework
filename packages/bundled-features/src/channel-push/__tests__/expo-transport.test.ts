import { describe, expect, test } from "bun:test";
import {
  createExpoPushTransport,
  type ExpoPushTransportOptions,
  expoErrorCodeOf,
} from "../expo-transport.ts";
import { pushTokenHashOf } from "../token-hash.ts";
import { PushPermanentError } from "../types.ts";

const MESSAGE = { token: "ExponentPushToken[abc]", title: "t", body: "b", data: {} };
const HASH8 = pushTokenHashOf(MESSAGE.token).slice(0, 8);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function setup(
  respond: (url: string, body: unknown) => Response | Promise<Response>,
  onDeviceNotRegistered?: (tokenHash: string) => Promise<void>,
  presentation?: ExpoPushTransportOptions["presentation"],
) {
  const calls: { url: string; body: unknown }[] = [];
  const logs: string[] = [];
  const scheduled: { run: () => void; delayMs: number }[] = [];
  const fakeFetch = async (url: string, init: RequestInit) => {
    const body: unknown = JSON.parse(String(init.body));
    calls.push({ url, body });
    return respond(url, body);
  };
  const transport = createExpoPushTransport({
    fetch: fakeFetch,
    schedule: (run, delayMs) => scheduled.push({ run, delayMs }),
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    ...(onDeviceNotRegistered !== undefined && { onDeviceNotRegistered }),
    ...(presentation !== undefined && { presentation }),
  });
  async function fireNextTimer() {
    const next = scheduled.shift();
    if (next === undefined) throw new Error("no timer scheduled");
    next.run();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  }
  const receiptCalls = () => calls.filter((call) => call.url.endsWith("/getReceipts"));
  return { transport, calls, logs, scheduled, fireNextTimer, receiptCalls };
}

const acceptTicket = (id = "t1") => jsonResponse({ data: { status: "ok", id } });

describe("expo push transport", () => {
  test("an access token goes out as bearer header on sends and receipt requests, none without it", async () => {
    const headersSeen: Record<string, string>[] = [];
    const scheduled: (() => Promise<void>)[] = [];
    const fetchWithHeaders = async (url: string, init: RequestInit) => {
      headersSeen.push(init.headers as Record<string, string>);
      return url.endsWith("/getReceipts") ? jsonResponse({ data: {} }) : acceptTicket();
    };
    const withToken = createExpoPushTransport({
      accessToken: "expo-secret",
      fetch: fetchWithHeaders,
      schedule: (run) => scheduled.push(run),
      log: { info: () => {}, warn: () => {} },
    });
    await withToken.send(MESSAGE);
    await scheduled[0]?.();
    expect(headersSeen).toHaveLength(2);
    for (const headers of headersSeen) expect(headers["Authorization"]).toBe("Bearer expo-secret");

    headersSeen.length = 0;
    const anonymous = createExpoPushTransport({
      fetch: fetchWithHeaders,
      schedule: () => {},
      log: { info: () => {}, warn: () => {} },
    });
    await anonymous.send(MESSAGE);
    expect(headersSeen[0]).not.toHaveProperty("Authorization");
  });

  test("without presentation the request body holds exactly token, title, body and data", async () => {
    const { transport, calls } = setup(() => acceptTicket());
    await transport.send({ ...MESSAGE, notificationType: "app:notify:alarm" });
    expect(calls[0]?.body).toEqual({ to: MESSAGE.token, title: "t", body: "b", data: {} });
  });

  test("presentation adds sound, priority, channel and interruption level to the body, chosen per message", async () => {
    const { transport, calls } = setup(
      () => acceptTicket(),
      undefined,
      (message) =>
        message.notificationType === "app:notify:alarm"
          ? {
              sound: "default",
              priority: "high",
              channelId: "alarm",
              interruptionLevel: "time-sensitive",
            }
          : {},
    );
    await transport.send({ ...MESSAGE, notificationType: "app:notify:alarm" });
    await transport.send({ ...MESSAGE, notificationType: "app:notify:digest" });
    expect(calls[0]?.body).toEqual({
      to: MESSAGE.token,
      title: "t",
      body: "b",
      data: {},
      sound: "default",
      priority: "high",
      channelId: "alarm",
      interruptionLevel: "time-sensitive",
    });
    expect(calls[1]?.body).toEqual({ to: MESSAGE.token, title: "t", body: "b", data: {} });
  });

  test("a message with sound rings, is time-sensitive and expires after its time to live", async () => {
    const { transport, calls } = setup(
      () => acceptTicket(),
      undefined,
      () => ({ channelId: "alarm", priority: "normal" }),
    );
    await transport.send({ ...MESSAGE, sound: true, timeToLiveSeconds: 600 });
    expect(calls[0]?.body).toEqual({
      to: MESSAGE.token,
      title: "t",
      body: "b",
      data: {},
      sound: "default",
      priority: "high",
      channelId: "alarm",
      interruptionLevel: "time-sensitive",
      ttl: 600,
    });
  });

  test("a message without sound sends none, whatever the presentation chose", async () => {
    const { transport, calls } = setup(
      () => acceptTicket(),
      undefined,
      () => ({ sound: "default", interruptionLevel: "time-sensitive", channelId: "notices" }),
    );
    await transport.send({ ...MESSAGE, sound: false });
    expect(calls[0]?.body).toEqual({
      to: MESSAGE.token,
      title: "t",
      body: "b",
      data: {},
      channelId: "notices",
    });
  });

  test("a push request Expo rejects with 4xx is permanent, so the send job does not retry it", async () => {
    for (const status of [400, 401, 403]) {
      const { transport } = setup(() => jsonResponse({}, status));
      await expect(transport.send(MESSAGE)).rejects.toBeInstanceOf(PushPermanentError);
    }
  });

  test("timeouts, rate limits and server errors stay retryable", async () => {
    for (const status of [408, 429, 500, 503]) {
      const { transport } = setup(() => jsonResponse({}, status));
      const failure = await transport.send(MESSAGE).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(PushPermanentError);
    }
  });

  test("a rejected ticket throws and logs the fixed code with the token hash", async () => {
    const { transport, logs } = setup(() =>
      jsonResponse({ data: { status: "error", details: { error: "DeviceNotRegistered" } } }),
    );
    await expect(transport.send(MESSAGE)).rejects.toThrow("DeviceNotRegistered");
    expect(logs).toEqual([`push.ticket DeviceNotRegistered ${HASH8}`]);
  });

  test("an unknown error code is logged as other", async () => {
    const { transport, logs } = setup(() =>
      jsonResponse({
        data: { status: "error", message: "Secret text", details: { error: "Weird" } },
      }),
    );
    await expect(transport.send(MESSAGE)).rejects.toThrow("other");
    expect(logs).toEqual([`push.ticket other ${HASH8}`]);
    expect(expoErrorCodeOf(undefined)).toBe("other");
  });

  test("a ticket without an error code never throws Expo's free text, which can carry the token", async () => {
    const { transport } = setup(() =>
      jsonResponse({
        data: { status: "error", message: '"ExponentPushToken[abc]" is not a valid recipient' },
      }),
    );
    await expect(transport.send(MESSAGE)).rejects.toThrow(/^other$/);
  });

  test("a ticket for an unregistered device removes the device and still throws a permanent error, so nothing counts it as delivered", async () => {
    const removed: string[] = [];
    const { transport } = setup(
      () => jsonResponse({ data: { status: "error", details: { error: "DeviceNotRegistered" } } }),
      async (tokenHash) => {
        removed.push(tokenHash);
      },
    );
    await expect(transport.send(MESSAGE)).rejects.toBeInstanceOf(PushPermanentError);
    expect(removed).toEqual([pushTokenHashOf(MESSAGE.token)]);
  });

  test("a failing removal keeps the failure visible: the ticket still throws and the failure is logged", async () => {
    const { transport, logs } = setup(
      () => jsonResponse({ data: { status: "error", details: { error: "DeviceNotRegistered" } } }),
      async () => {
        throw new Error("db down");
      },
    );
    await expect(transport.send(MESSAGE)).rejects.toThrow("DeviceNotRegistered");
    expect(logs).toEqual([
      `push.ticket DeviceNotRegistered ${HASH8}`,
      `push.unregister_failed ${HASH8} Error`,
    ]);
  });

  test("a receipt for an unregistered device removes the device", async () => {
    const removed: string[] = [];
    const { transport, fireNextTimer } = setup(
      (url) =>
        url.endsWith("/send")
          ? acceptTicket()
          : jsonResponse({
              data: { t1: { status: "error", details: { error: "DeviceNotRegistered" } } },
            }),
      async (tokenHash) => {
        removed.push(tokenHash);
      },
    );
    await transport.send(MESSAGE);
    await fireNextTimer();
    expect(removed).toEqual([pushTokenHashOf(MESSAGE.token)]);
  });

  test("two accepted tickets share one timer and one receipts call, errors are logged with the code", async () => {
    let ticketNumber = 0;
    const { transport, scheduled, fireNextTimer, receiptCalls, logs } = setup((url) => {
      if (url.endsWith("/send")) {
        ticketNumber += 1;
        return acceptTicket(`t${ticketNumber}`);
      }
      return jsonResponse({
        data: {
          t1: { status: "ok" },
          t2: { status: "error", details: { error: "InvalidCredentials" } },
        },
      });
    });
    await transport.send(MESSAGE);
    await transport.send(MESSAGE);
    expect(scheduled.map((entry) => entry.delayMs)).toEqual([60_000]);
    await fireNextTimer();

    expect(receiptCalls()).toHaveLength(1);
    expect(receiptCalls()[0]?.body).toEqual({ ids: ["t1", "t2"] });
    expect(logs).toEqual([
      `push.receipt InvalidCredentials ${HASH8}`,
      "push.receipts ok=1 error=1 retrying=0 gave_up=0",
    ]);
    expect(scheduled).toEqual([]);
  });

  test("a receipt missing at the first flush is asked for again after 5 minutes and logged when it arrives", async () => {
    let receiptRequests = 0;
    const { transport, scheduled, fireNextTimer, logs } = setup((url) => {
      if (url.endsWith("/send")) return acceptTicket();
      receiptRequests += 1;
      return jsonResponse({ data: receiptRequests === 1 ? {} : { t1: { status: "ok" } } });
    });
    await transport.send(MESSAGE);
    await fireNextTimer();
    expect(scheduled.map((entry) => entry.delayMs)).toEqual([300_000]);
    await fireNextTimer();

    expect(logs).toEqual([
      "push.receipts ok=0 error=0 retrying=1 gave_up=0",
      "push.receipts ok=1 error=0 retrying=0 gave_up=0",
    ]);
    expect(scheduled).toEqual([]);
  });

  test("a receipt that never arrives is asked for three times at 60 s, 5 min, 5 min, then counted as pending", async () => {
    const { transport, scheduled, fireNextTimer, receiptCalls, logs } = setup((url) =>
      url.endsWith("/send") ? acceptTicket() : jsonResponse({ data: {} }),
    );
    await transport.send(MESSAGE);
    const delays = [scheduled[0]?.delayMs];
    await fireNextTimer();
    delays.push(scheduled[0]?.delayMs);
    await fireNextTimer();
    delays.push(scheduled[0]?.delayMs);
    await fireNextTimer();

    expect(delays).toStrictEqual([60_000, 300_000, 300_000]);
    expect(receiptCalls()).toHaveLength(3);
    expect(scheduled).toEqual([]);
    expect(logs).toEqual([
      "push.receipts ok=0 error=0 retrying=1 gave_up=0",
      "push.receipts ok=0 error=0 retrying=1 gave_up=0",
      "push.receipts ok=0 error=0 retrying=0 gave_up=1",
    ]);
  });

  test("a failing receipts fetch is retried and the receipt is reported once it works", async () => {
    let receiptRequests = 0;
    const { transport, scheduled, fireNextTimer, logs } = setup((url) => {
      if (url.endsWith("/send")) return acceptTicket();
      receiptRequests += 1;
      return receiptRequests === 1
        ? jsonResponse({}, 503)
        : jsonResponse({ data: { t1: { status: "ok" } } });
    });
    await transport.send(MESSAGE);
    await fireNextTimer();
    expect(scheduled.map((entry) => entry.delayMs)).toEqual([300_000]);
    await fireNextTimer();

    expect(logs).toEqual([
      "push.receipts fetch_failed 503",
      "push.receipts ok=0 error=0 retrying=1 gave_up=0",
      "push.receipts ok=1 error=0 retrying=0 gave_up=0",
    ]);
  });
});
