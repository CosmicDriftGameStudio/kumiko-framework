import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { TranscribeStreamProvider } from "@cosmicdrift/kumiko-ai-foundation";
import {
  LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER,
  LIVE_TRANSCRIBE_TICKET_TTL_MS,
} from "../constants.ts";
import {
  liveTranscriptionSessionCount,
  registerLiveTranscription,
  releaseLiveTranscription,
  setLiveTranscriptionClock,
  takeLiveTranscription,
} from "../live-transcription.ts";

const provider = {} as TranscribeStreamProvider; // @cast-boundary the registry only stores the provider
const alice = { tenantId: "t1", userId: "alice" };
const bob = { tenantId: "t1", userId: "bob" };

let now = 1_000_000;
const register = (owner: { tenantId: string; userId: string }) =>
  registerLiveTranscription({
    ...owner,
    provider,
    bookSeconds: async () => ({ exhausted: false }),
    reserveSeconds: async (_ctx, wantedSeconds) => wantedSeconds,
    releaseReservation: async () => {},
    maxSeconds: 60,
  });

// The registry is module state shared across test files in one bun process:
// pin the clock per test and restore the real one afterwards.
beforeEach(() => {
  setLiveTranscriptionClock(() => now);
});

afterAll(() => {
  setLiveTranscriptionClock(Date.now);
});

afterEach(() => {
  now += LIVE_TRANSCRIBE_TICKET_TTL_MS * 10;
  // the insert sweeps the expired untaken entries
  const ticket = register(alice);
  if (ticket) releaseLiveTranscription(ticket);
});

describe("live transcription registry", () => {
  test("a ticket can be taken once, by its owner", () => {
    const ticket = register(alice) as string;
    expect(takeLiveTranscription(ticket, bob)).toBeUndefined();
    expect(takeLiveTranscription(ticket, { tenantId: "t2", userId: "alice" })).toBeUndefined();
    expect(takeLiveTranscription(ticket, alice)?.maxSeconds).toBe(60);
    expect(takeLiveTranscription(ticket, alice)).toBeUndefined();
    releaseLiveTranscription(ticket);
    expect(liveTranscriptionSessionCount()).toBe(0);
  });

  test("an untaken ticket expires after the TTL and is swept on the next insert", () => {
    const ticket = register(alice) as string;
    now += LIVE_TRANSCRIBE_TICKET_TTL_MS;
    expect(takeLiveTranscription(ticket, alice)).toBeUndefined();
    register(bob);
    expect(liveTranscriptionSessionCount()).toBe(1);
  });

  test("an untaken ticket is dropped by its own timer, without another register", () => {
    jest.useFakeTimers();
    try {
      register(alice);
      expect(liveTranscriptionSessionCount()).toBe(1);
      jest.advanceTimersByTime(LIVE_TRANSCRIBE_TICKET_TTL_MS);
      expect(liveTranscriptionSessionCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a user is capped at the parallel session limit, other users are not affected", () => {
    const tickets = Array.from({ length: LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER }, () =>
      register(alice),
    );
    expect(tickets.every((ticket) => ticket !== undefined)).toBe(true);
    expect(register(alice)).toBeUndefined();
    expect(register(bob)).toEqual(expect.any(String));
    releaseLiveTranscription(tickets[0] as string);
    expect(register(alice)).toEqual(expect.any(String));
  });

  test("tickets are unguessable and unique", () => {
    const first = register(alice) as string;
    const second = register(alice) as string;
    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(43);
  });
});
