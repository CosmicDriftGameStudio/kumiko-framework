import { describe, expect, test } from "bun:test";
import type { LiveEvent } from "../../sse/live-events.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { createNativeLiveEvents } = await import("../live-events.ts");
type NativeXhr = import("../live-events.ts").NativeXhr;

class FakeXhr implements NativeXhr {
  static instances: FakeXhr[] = [];
  readonly headers = new Map<string, string>();
  readonly listeners = new Map<string, () => void>();
  method = "";
  url = "";
  withCredentials = true;
  readyState = 0;
  status = 0;
  responseText = "";
  aborted = false;

  constructor() {
    FakeXhr.instances.push(this);
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers.set(name, value);
  }

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }

  send(): void {}

  abort(): void {
    this.aborted = true;
    this.listeners.get("abort")?.();
  }

  headersReceived(status: number): void {
    this.status = status;
    this.readyState = 2;
    this.listeners.get("readystatechange")?.();
  }

  receive(chunk: string): void {
    this.readyState = 3;
    this.responseText += chunk;
    this.listeners.get("progress")?.();
  }

  done(status: number, body: string): void {
    this.status = status;
    this.readyState = 4;
    this.responseText = body;
    this.listeners.get("readystatechange")?.();
  }
}

type Timer = { delayMs: number; run: () => void };

function setup(overrides: { token?: string | undefined; maxResponseChars?: number } = {}) {
  FakeXhr.instances = [];
  const reconnects: Timer[] = [];
  let sessionEnded = 0;
  const subscribe = createNativeLiveEvents({
    serverUrl: "https://api.example.test",
    getToken: () => ("token" in overrides ? overrides.token : "tok-1"),
    onSessionEnded: () => {
      sessionEnded += 1;
    },
    createXhr: () => new FakeXhr(),
    timers: {
      set: (run, delayMs) => {
        reconnects.push({ delayMs, run });
        return () => {};
      },
    },
    stallTimers: { set: () => () => {} },
    random: () => 0,
    now: () => Date.UTC(2026, 0, 1),
    networkOnline: () => () => {},
    ...(overrides.maxResponseChars !== undefined && {
      maxResponseChars: overrides.maxResponseChars,
    }),
  });
  return { subscribe, reconnects, sessionEndedCount: () => sessionEnded };
}

const invoiceBlock = (id: string): string =>
  `event: invoice\ndata: ${JSON.stringify({
    id,
    aggregateType: "invoice",
    version: 1,
    eventType: "updated",
    createdAt: "2026-01-01T00:00:00.000Z",
  })}\n\n`;

describe("createNativeLiveEvents", () => {
  test("requests the stream with a bearer header and without cookies", () => {
    const { subscribe } = setup();
    subscribe("invoice", () => {});
    const xhr = FakeXhr.instances[0];
    expect(xhr?.method).toBe("GET");
    expect(xhr?.url).toBe("https://api.example.test/api/sse");
    expect(xhr?.headers.get("Accept")).toBe("text/event-stream");
    expect(xhr?.headers.get("Authorization")).toBe("Bearer tok-1");
    expect(xhr?.withCredentials).toBe(false);
  });

  test("sends no Authorization header without a token", () => {
    const { subscribe } = setup({ token: undefined });
    subscribe("invoice", () => {});
    expect(FakeXhr.instances[0]?.headers.has("Authorization")).toBe(false);
  });

  test("delivers exactly the complete frames, also when a block spans two chunks", () => {
    const { subscribe } = setup();
    const received: LiveEvent[] = [];
    subscribe("invoice", (e) => received.push(e));
    const xhr = FakeXhr.instances[0];
    xhr?.headersReceived(200);
    expect(received.map((e) => e.data.eventType)).toEqual(["live.resync"]);

    const first = invoiceBlock("a");
    const second = invoiceBlock("b");
    const cut = second.length - 10;
    xhr?.receive(first + second.slice(0, cut));
    expect(received.map((e) => e.data.id)).toStrictEqual([undefined, "a"]);
    xhr?.receive(second.slice(cut));
    expect(received.map((e) => e.data.id)).toStrictEqual([undefined, "a", "b"]);
    xhr?.receive("event: ping\ndata: \n\n");
    expect(received).toHaveLength(3);
  });

  test("a 401 with a session-ended code reports the session end and does not reconnect", () => {
    const { subscribe, reconnects, sessionEndedCount } = setup();
    subscribe("invoice", () => {});
    const xhr = FakeXhr.instances[0];
    xhr?.headersReceived(401);
    xhr?.done(401, JSON.stringify({ error: { code: "session_invalid" } }));
    expect(sessionEndedCount()).toBe(1);
    expect(reconnects).toHaveLength(0);
    expect(FakeXhr.instances).toHaveLength(1);
  });

  test("a 429 or a network error reconnects with backoff instead of ending the session", () => {
    const { subscribe, reconnects, sessionEndedCount } = setup();
    subscribe("invoice", () => {});
    FakeXhr.instances[0]?.done(429, JSON.stringify({ error: { code: "too_many_connections" } }));
    expect(sessionEndedCount()).toBe(0);
    expect(reconnects).toHaveLength(1);
    reconnects[0]?.run();
    expect(FakeXhr.instances).toHaveLength(2);
    FakeXhr.instances[1]?.listeners.get("error")?.();
    expect(reconnects).toHaveLength(2);
    expect(reconnects[1]?.delayMs).toBeGreaterThan(reconnects[0]?.delayMs ?? 0);
  });

  test("the token is read fresh for every connection", () => {
    FakeXhr.instances = [];
    let token = "tok-1";
    const reconnects: (() => void)[] = [];
    const subscribe = createNativeLiveEvents({
      serverUrl: "https://api.example.test",
      getToken: () => token,
      createXhr: () => new FakeXhr(),
      timers: {
        set: (run) => {
          reconnects.push(run);
          return () => {};
        },
      },
      stallTimers: { set: () => () => {} },
      networkOnline: () => () => {},
    });
    subscribe("invoice", () => {});
    token = "tok-2";
    FakeXhr.instances[0]?.listeners.get("error")?.();
    reconnects[0]?.();
    expect(FakeXhr.instances[1]?.headers.get("Authorization")).toBe("Bearer tok-2");
  });

  test("past the size limit the stream is rebuilt and the next open resyncs", () => {
    const { subscribe, reconnects } = setup({ maxResponseChars: 100 });
    const received: LiveEvent[] = [];
    subscribe("invoice", (e) => received.push(e));
    const first = FakeXhr.instances[0];
    first?.headersReceived(200);
    first?.receive(invoiceBlock("a"));
    expect(first?.aborted).toBe(true);
    expect(reconnects).toHaveLength(1);
    reconnects[0]?.run();
    const second = FakeXhr.instances[1];
    expect(second).toBeDefined();
    second?.headersReceived(200);
    expect(received.map((e) => e.data.eventType)).toEqual([
      "live.resync",
      "updated",
      "live.resync",
    ]);
  });

  test("closing the last subscriber aborts the request", () => {
    const { subscribe } = setup();
    const off = subscribe("invoice", () => {});
    off();
    expect(FakeXhr.instances[0]?.aborted).toBe(true);
  });
});

describe("live stream with a renewed token", () => {
  type Renewal = "renewed" | "unreachable" | "ended";
  const refusal = JSON.stringify({ error: { code: "session_invalid" } });
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  function renewingSetup(answers: readonly Renewal[], firstRenewal?: Promise<Renewal>) {
    FakeXhr.instances = [];
    let token = "tok-1";
    let renewals = 0;
    let sessionEnded = 0;
    const reconnects: (() => void)[] = [];
    const subscribe = createNativeLiveEvents({
      serverUrl: "https://api.example.test",
      getToken: () => token,
      onSessionEnded: () => {
        sessionEnded += 1;
      },
      renewSession: async () => {
        const answer =
          renewals === 0 && firstRenewal !== undefined
            ? await firstRenewal
            : (answers[renewals] ?? "ended");
        renewals += 1;
        if (answer === "renewed") token = `tok-${renewals + 1}`;
        return answer;
      },
      createXhr: () => new FakeXhr(),
      timers: {
        set: (run) => {
          reconnects.push(run);
          return () => {};
        },
      },
      stallTimers: { set: () => () => {} },
      random: () => 0,
      now: () => Date.UTC(2026, 0, 1),
      networkOnline: () => () => {},
    });
    return {
      subscribe,
      reconnects,
      renewals: () => renewals,
      sessionEndedCount: () => sessionEnded,
    };
  }

  test("a refused handshake renews and reconnects at once with the new token", async () => {
    const { subscribe, renewals, sessionEndedCount } = renewingSetup(["renewed"]);
    subscribe("invoice", () => {});
    FakeXhr.instances[0]?.done(401, refusal);
    await settle();
    expect(renewals()).toBe(1);
    expect(FakeXhr.instances).toHaveLength(2);
    expect(FakeXhr.instances[1]?.headers.get("Authorization")).toBe("Bearer tok-2");
    expect(sessionEndedCount()).toBe(0);
  });

  test("a session-ended frame on an open stream renews and reconnects", async () => {
    const { subscribe, renewals, sessionEndedCount } = renewingSetup(["renewed"]);
    subscribe("invoice", () => {});
    const first = FakeXhr.instances[0];
    first?.headersReceived(200);
    first?.receive(
      `event: session-ended\ndata: ${JSON.stringify({ code: "session_invalid" })}\n\n`,
    );
    await settle();
    expect(renewals()).toBe(1);
    expect(first?.aborted).toBe(true);
    expect(FakeXhr.instances[1]?.headers.get("Authorization")).toBe("Bearer tok-2");
    expect(sessionEndedCount()).toBe(0);
  });

  test("a refusal again before the new stream opened ends the session without a second renewal", async () => {
    const { subscribe, renewals, sessionEndedCount } = renewingSetup(["renewed", "renewed"]);
    subscribe("invoice", () => {});
    FakeXhr.instances[0]?.done(401, refusal);
    await settle();
    FakeXhr.instances[1]?.done(401, refusal);
    await settle();
    expect(renewals()).toBe(1);
    expect(sessionEndedCount()).toBe(1);
    expect(FakeXhr.instances).toHaveLength(2);
  });

  test("a refused renewal ends the session", async () => {
    const { subscribe, sessionEndedCount } = renewingSetup(["ended"]);
    subscribe("invoice", () => {});
    FakeXhr.instances[0]?.done(401, refusal);
    await settle();
    expect(sessionEndedCount()).toBe(1);
    expect(FakeXhr.instances).toHaveLength(1);
  });

  test("a renewal without network keeps the session and waits for the next reconnect", async () => {
    const { subscribe, reconnects, renewals, sessionEndedCount } = renewingSetup([
      "unreachable",
      "renewed",
    ]);
    subscribe("invoice", () => {});
    FakeXhr.instances[0]?.done(401, refusal);
    await settle();
    expect(sessionEndedCount()).toBe(0);
    expect(reconnects).toHaveLength(1);
    reconnects[0]?.();
    FakeXhr.instances[1]?.done(401, refusal);
    await settle();
    expect(renewals()).toBe(2);
    expect(sessionEndedCount()).toBe(0);
    expect(FakeXhr.instances[2]?.headers.get("Authorization")).toBe("Bearer tok-3");
  });

  for (const firstOutcome of ["still running", "unreachable"] as const) {
    test(`a subscriber that returns while the renewal is ${firstOutcome} does not end the session on the next refusal`, async () => {
      let finishFirst: (answer: Renewal) => void = () => {};
      const first = new Promise<Renewal>((resolve) => {
        finishFirst = resolve;
      });
      const { subscribe, sessionEndedCount } = renewingSetup(["unreachable", "renewed"], first);
      const unsubscribe = subscribe("invoice", () => {});
      FakeXhr.instances[0]?.done(401, refusal);
      unsubscribe();
      if (firstOutcome === "unreachable") {
        finishFirst("unreachable");
        await settle();
      }
      subscribe("invoice", () => {});
      FakeXhr.instances[1]?.done(401, refusal);
      await settle();
      expect(sessionEndedCount()).toBe(0);
      finishFirst("unreachable");
      await settle();
      expect(sessionEndedCount()).toBe(0);
    });
  }
});
