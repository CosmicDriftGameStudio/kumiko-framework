import { describe, expect, test } from "bun:test";
import { LIVE_RESYNC_EVENT_TYPE, type LiveEvent } from "../../sse/live-events.tsx";
import {
  createLiveEventChannel,
  type LiveEventTimers,
  type LiveStreamHandlers,
  type LiveStreamTransport,
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  reconnectDelayMs,
  SSE_STALL_TIMEOUT_MS,
} from "../live-event-channel.ts";

type FakeStream = {
  readonly handlers: LiveStreamHandlers;
  readonly expected: string[];
  closed: boolean;
};

function fakeTransport(): { transport: LiveStreamTransport; streams: FakeStream[] } {
  const streams: FakeStream[] = [];
  const transport: LiveStreamTransport = (handlers) => {
    const stream: FakeStream = { handlers, expected: [], closed: false };
    streams.push(stream);
    return {
      close: () => {
        stream.closed = true;
      },
      expectFrame: (name) => stream.expected.push(name),
    };
  };
  return { transport, streams };
}

type FakeTimers = LiveEventTimers & {
  readonly scheduled: { delayMs: number; run: () => void; cancelled: boolean }[];
};

function fakeTimers(): FakeTimers {
  const scheduled: FakeTimers["scheduled"] = [];
  return {
    scheduled,
    set: (run, delayMs) => {
      const entry = { delayMs, run, cancelled: false };
      scheduled.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
  };
}

function setup(extra: { onSessionEnded?: () => void } = {}) {
  const { transport, streams } = fakeTransport();
  const timers = fakeTimers();
  const stallTimers = fakeTimers();
  const subscribe = createLiveEventChannel({
    transport,
    timers,
    stallTimers,
    random: () => 0,
    now: () => Date.UTC(2026, 0, 1),
    ...extra,
  });
  return { subscribe, streams, timers, stallTimers };
}

const invoiceFrame = JSON.stringify({
  id: "e1",
  aggregateType: "invoice",
  version: 1,
  eventType: "updated",
  createdAt: "2026-01-01T00:00:00.000Z",
});

describe("createLiveEventChannel", () => {
  test("connects lazily on the first subscriber and closes with the last one", () => {
    const { subscribe, streams } = setup();
    expect(streams).toHaveLength(0);
    const offA = subscribe("invoice", () => {});
    const offB = subscribe("user", () => {});
    expect(streams).toHaveLength(1);
    expect(streams[0]?.expected).toEqual(["invoice", "user"]);
    offA();
    expect(streams[0]?.closed).toBe(false);
    offB();
    expect(streams[0]?.closed).toBe(true);
  });

  test("every open delivers a resync to all subscribers, the first one included", () => {
    const { subscribe, streams } = setup();
    const invoices: LiveEvent[] = [];
    const users: LiveEvent[] = [];
    subscribe("invoice", (e) => invoices.push(e));
    subscribe("user", (e) => users.push(e));
    streams[0]?.handlers.onOpen();
    expect(invoices.map((e) => e.data.eventType)).toEqual([LIVE_RESYNC_EVENT_TYPE]);
    expect(users.map((e) => e.data.eventType)).toEqual([LIVE_RESYNC_EVENT_TYPE]);
    streams[0]?.handlers.onOpen();
    expect(invoices).toHaveLength(2);
  });

  test("a frame reaches only the subscribers of its entity", () => {
    const { subscribe, streams } = setup();
    const invoices: LiveEvent[] = [];
    const users: LiveEvent[] = [];
    subscribe("invoice", (e) => invoices.push(e));
    subscribe("user", (e) => users.push(e));
    streams[0]?.handlers.onFrame("invoice", invoiceFrame);
    expect(invoices).toHaveLength(1);
    expect(invoices[0]?.data.id).toBe("e1");
    expect(users).toHaveLength(0);
  });

  test("a malformed frame is dropped without reaching anyone", () => {
    const { subscribe, streams } = setup();
    const received: LiveEvent[] = [];
    subscribe("invoice", (e) => received.push(e));
    streams[0]?.handlers.onFrame("invoice", "{not json");
    expect(received).toHaveLength(0);
  });

  test("a stall closes the stream and reconnects after the backoff", () => {
    const { subscribe, streams, timers, stallTimers } = setup();
    subscribe("invoice", () => {});
    streams[0]?.handlers.onOpen();
    expect(stallTimers.scheduled.at(-1)?.delayMs).toBe(SSE_STALL_TIMEOUT_MS);
    stallTimers.scheduled.at(-1)?.run();
    expect(streams[0]?.closed).toBe(true);
    expect(timers.scheduled).toHaveLength(1);
    timers.scheduled[0]?.run();
    expect(streams).toHaveLength(2);
    expect(streams[1]?.expected).toEqual(["invoice"]);
  });

  test("a frame or ping re-arms the watchdog", () => {
    const { subscribe, streams, stallTimers } = setup();
    subscribe("invoice", () => {});
    streams[0]?.handlers.onOpen();
    const afterOpen = stallTimers.scheduled.length;
    streams[0]?.handlers.onFrame("ping", "");
    streams[0]?.handlers.onFrame("invoice", invoiceFrame);
    expect(stallTimers.scheduled).toHaveLength(afterOpen + 2);
    expect(stallTimers.scheduled[afterOpen - 1]?.cancelled).toBe(true);
  });

  test("the backoff grows with each failed attempt and resets after an open", () => {
    const { subscribe, streams, timers } = setup();
    subscribe("invoice", () => {});
    streams[0]?.handlers.onClosed({ sessionEnded: false });
    timers.scheduled[0]?.run();
    streams[1]?.handlers.onClosed({ sessionEnded: false });
    timers.scheduled[1]?.run();
    expect(timers.scheduled.map((t) => t.delayMs)).toEqual([
      reconnectDelayMs(0, 0),
      reconnectDelayMs(1, 0),
    ]);
    expect(timers.scheduled[1]?.delayMs).toBeGreaterThan(timers.scheduled[0]?.delayMs ?? 0);
    streams[2]?.handlers.onOpen();
    streams[2]?.handlers.onClosed({ sessionEnded: false });
    expect(timers.scheduled[2]?.delayMs).toBe(RECONNECT_BASE_DELAY_MS / 2);
  });

  test("the delay grows to the cap and jitter stays within the exponential window", () => {
    expect(reconnectDelayMs(0, 0)).toBe(500);
    expect(reconnectDelayMs(0, 0.999)).toBeLessThanOrEqual(1000);
    expect(reconnectDelayMs(30, 0)).toBe(RECONNECT_MAX_DELAY_MS / 2);
    expect(reconnectDelayMs(30, 0.999)).toBeLessThanOrEqual(RECONNECT_MAX_DELAY_MS);
  });

  test("the online signal ends the backoff wait", () => {
    const { transport, streams } = fakeTransport();
    const timers = fakeTimers();
    const online: (() => void)[] = [];
    const subscribe = createLiveEventChannel({
      transport,
      timers,
      stallTimers: fakeTimers(),
      random: () => 0,
      networkOnline: (listener) => {
        online.push(listener);
        return () => {};
      },
    });
    subscribe("invoice", () => {});
    streams[0]?.handlers.onClosed({ sessionEnded: false });
    expect(streams).toHaveLength(1);
    online[0]?.();
    expect(streams).toHaveLength(2);
    expect(timers.scheduled[0]?.cancelled).toBe(true);
  });

  test("a session end via frame is reported once and does not reconnect", () => {
    let ended = 0;
    const { subscribe, streams, timers } = setup({ onSessionEnded: () => (ended += 1) });
    subscribe("invoice", () => {});
    streams[0]?.handlers.onOpen();
    const endedFrame = JSON.stringify({ code: "session_invalid" });
    streams[0]?.handlers.onFrame("session-ended", endedFrame);
    streams[0]?.handlers.onFrame("session-ended", endedFrame);
    streams[0]?.handlers.onClosed({ sessionEnded: true });
    expect(ended).toBe(1);
    expect(timers.scheduled).toHaveLength(0);
    expect(streams).toHaveLength(1);
  });

  test("a stream that ends as an ordinary close after the session-ended frame does not reconnect", () => {
    let ended = 0;
    const { subscribe, streams, timers } = setup({ onSessionEnded: () => (ended += 1) });
    subscribe("invoice", () => {});
    streams[0]?.handlers.onOpen();
    streams[0]?.handlers.onFrame("session-ended", JSON.stringify({ code: "session_invalid" }));
    streams[0]?.handlers.onClosed({ sessionEnded: false });
    expect(ended).toBe(1);
    expect(timers.scheduled).toHaveLength(0);
    expect(streams).toHaveLength(1);
  });

  test("a session end reported by the transport is reported once and does not reconnect", () => {
    let ended = 0;
    const { subscribe, streams, timers } = setup({ onSessionEnded: () => (ended += 1) });
    subscribe("invoice", () => {});
    streams[0]?.handlers.onClosed({ sessionEnded: true });
    expect(ended).toBe(1);
    expect(timers.scheduled).toHaveLength(0);
  });

  test("a closed signal of a replaced stream is ignored", () => {
    const { subscribe, streams, timers } = setup();
    const off = subscribe("invoice", () => {});
    off();
    streams[0]?.handlers.onClosed({ sessionEnded: false });
    expect(timers.scheduled).toHaveLength(0);
  });

  test("no transport in this environment means no connection and no events", () => {
    const received: LiveEvent[] = [];
    const subscribe = createLiveEventChannel({ transport: () => undefined });
    const off = subscribe("invoice", (e) => received.push(e));
    off();
    expect(received).toHaveLength(0);
  });

  test("a transport that throws on connect does not block the next subscribe", () => {
    let connects = 0;
    const subscribe = createLiveEventChannel({
      transport: () => {
        connects += 1;
        if (connects === 1) throw new Error("bad url");
        return { close: () => {} };
      },
      timers: fakeTimers(),
      stallTimers: fakeTimers(),
      random: () => 0,
    });
    expect(() => subscribe("invoice", () => {})).toThrow("bad url");
    subscribe("invoice", () => {});
    expect(connects).toBe(2);
  });
});
