// Live dictation. The WebSocket route has no HandlerContext (no db, config or registry), so the
// provider is built inside a write handler and parked here under a random ticket that the route
// takes over in-process. The ticket never travels over the socket.

import { randomBytes } from "node:crypto";
import {
  createStreamingTranscribeProviderForTenant,
  TRANSCRIBE_STREAM_SAMPLE_RATE,
  type TranscribeStreamProvider,
} from "@cosmicdrift/kumiko-ai-foundation";
import { defineWriteHandler, type WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  type CallerAccess,
  LIVE_TRANSCRIBE_MAX_SESSION_SECONDS,
  LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER,
  LIVE_TRANSCRIBE_START_QN,
  LIVE_TRANSCRIBE_TICKET_TTL_MS,
} from "./constants.ts";
import { AGENT_REASONS } from "./types.ts";

type StreamingTranscription = Awaited<
  ReturnType<typeof createStreamingTranscribeProviderForTenant>
>;

const BYTES_PER_SAMPLE = 2;
export const PCM_BYTES_PER_SECOND = TRANSCRIBE_STREAM_SAMPLE_RATE * BYTES_PER_SAMPLE;

export type LiveTranscriptionEntry = {
  readonly tenantId: string;
  readonly userId: string;
  readonly provider: TranscribeStreamProvider;
  /** Bound to the budget resolved at start; the booking request passes its own context. */
  readonly bookSeconds: StreamingTranscription["bookSeconds"];
  readonly reserveSeconds: StreamingTranscription["reserveSeconds"];
  readonly releaseReservation: StreamingTranscription["releaseReservation"];
  /** Smaller of the budget left and the per-session cap; lowered to what the reservation got. */
  maxSeconds: number;
  measuredBytes: number;
  bookedSeconds: number;
  readonly expiresAt: number;
  taken: boolean;
  /** Drops an untaken ticket after the TTL, so a parked provider (and its key closure) does not wait for the next register. */
  expiryTimer?: ReturnType<typeof setTimeout>;
};

type Owner = { readonly tenantId: string; readonly userId: string };

const sessions = new Map<string, LiveTranscriptionEntry>();

/** Injectable so the registry's expiry can be tested without waiting. */
let clock: () => number = Date.now;
export function setLiveTranscriptionClock(next: () => number): void {
  clock = next;
}

function sweepExpiredUntaken(): void {
  const now = clock();
  for (const [ticket, entry] of sessions) {
    if (!entry.taken && entry.expiresAt <= now) {
      clearTimeout(entry.expiryTimer);
      sessions.delete(ticket);
    }
  }
}

/** Returns the ticket, or undefined when the user is at the session cap. */
export function registerLiveTranscription(
  init: Omit<
    LiveTranscriptionEntry,
    "measuredBytes" | "bookedSeconds" | "expiresAt" | "taken" | "expiryTimer"
  >,
): string | undefined {
  sweepExpiredUntaken();
  let owned = 0;
  for (const entry of sessions.values()) {
    if (entry.tenantId === init.tenantId && entry.userId === init.userId) owned++;
  }
  if (owned >= LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER) return undefined;
  const ticket = randomBytes(32).toString("base64url");
  const entry: LiveTranscriptionEntry = {
    ...init,
    measuredBytes: 0,
    bookedSeconds: 0,
    expiresAt: clock() + LIVE_TRANSCRIBE_TICKET_TTL_MS,
    taken: false,
  };
  entry.expiryTimer = setTimeout(() => {
    if (!entry.taken) sessions.delete(ticket);
  }, LIVE_TRANSCRIBE_TICKET_TTL_MS);
  entry.expiryTimer.unref?.();
  sessions.set(ticket, entry);
  return ticket;
}

function ownedEntry(ticket: string, owner: Owner): LiveTranscriptionEntry | undefined {
  const entry = sessions.get(ticket);
  if (!entry || entry.tenantId !== owner.tenantId || entry.userId !== owner.userId) {
    return undefined;
  }
  return entry;
}

/** Single use: a second take, an expired ticket or another user's ticket yields undefined. */
export function takeLiveTranscription(
  ticket: string,
  owner: Owner,
): LiveTranscriptionEntry | undefined {
  const entry = ownedEntry(ticket, owner);
  if (!entry || entry.taken || entry.expiresAt <= clock()) return undefined;
  entry.taken = true;
  clearTimeout(entry.expiryTimer);
  return entry;
}

export function findLiveTranscription(
  ticket: string,
  owner: Owner,
): LiveTranscriptionEntry | undefined {
  return ownedEntry(ticket, owner);
}

export function releaseLiveTranscription(ticket: string): void {
  clearTimeout(sessions.get(ticket)?.expiryTimer);
  sessions.delete(ticket);
}

/** Only the socket route calls this, with the byte count it received itself. */
export function addMeasuredBytes(ticket: string, bytes: number): void {
  const entry = sessions.get(ticket);
  if (entry) entry.measuredBytes += bytes;
}

export function liveTranscriptionSessionCount(): number {
  return sessions.size;
}

export type LiveTranscriptionStartResult = { readonly ticket: string; readonly maxSeconds: number };

export function buildLiveTranscriptionStartHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "live-transcription-start",
    schema: z.object({}),
    ...callerAccess,
    agent: { expose: false },
    rateLimit: { per: "user", limit: 20, windowSeconds: 60 },
    handler: async (event, ctx): Promise<WriteResult<LiveTranscriptionStartResult>> => {
      let created: StreamingTranscription;
      try {
        created = await createStreamingTranscribeProviderForTenant(
          ctx,
          event.user.tenantId,
          LIVE_TRANSCRIBE_START_QN,
        );
      } catch (err) {
        if (err instanceof UnprocessableError) {
          return failUnprocessable(AGENT_REASONS.liveTranscribeUnavailable);
        }
        // The factory enforces the seconds budget: its CapExceededError propagates as the 429.
        throw err;
      }
      const maxSeconds = Math.min(
        created.maxSeconds ?? LIVE_TRANSCRIBE_MAX_SESSION_SECONDS,
        LIVE_TRANSCRIBE_MAX_SESSION_SECONDS,
      );
      const ticket = registerLiveTranscription({
        tenantId: event.user.tenantId,
        userId: event.user.id,
        provider: created.provider,
        bookSeconds: created.bookSeconds,
        reserveSeconds: created.reserveSeconds,
        releaseReservation: created.releaseReservation,
        maxSeconds,
      });
      if (ticket === undefined) return failUnprocessable(AGENT_REASONS.liveTranscribeUnavailable);
      created.logPlatformKeyUse();
      return { isSuccess: true, data: { ticket, maxSeconds } };
    },
  });
}

const reserveSchema = z.object({ ticket: z.string().min(1).max(200) });

export type LiveTranscriptionReserveResult = { readonly maxSeconds: number };

/** Reserves the session's seconds on the budget once the socket has taken the ticket; the start only checks. */
export function buildLiveTranscriptionReserveHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "live-transcription-reserve",
    schema: reserveSchema,
    ...callerAccess,
    agent: { expose: false },
    rateLimit: { per: "user", limit: 20, windowSeconds: 60 },
    handler: async (event, ctx): Promise<WriteResult<LiveTranscriptionReserveResult>> => {
      const entry = findLiveTranscription(event.payload.ticket, {
        tenantId: event.user.tenantId,
        userId: event.user.id,
      });
      if (!entry?.taken) return failUnprocessable(AGENT_REASONS.liveTranscribeUnavailable);
      // The budget's CapExceededError propagates as the 429; a repeated call gets the same amount.
      entry.maxSeconds = await entry.reserveSeconds(ctx, entry.maxSeconds);
      return { isSuccess: true, data: { maxSeconds: entry.maxSeconds } };
    },
  });
}

// The amount is never read from the payload: it is derived from the bytes the socket route
// counted itself, so a client cannot book (or skip booking) seconds by choosing a number.
const bookSchema = z.object({
  ticket: z.string().min(1).max(200),
  /** The session is over: round the remainder up instead of down. */
  final: z.boolean().optional(),
});

export function buildLiveTranscriptionBookHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "live-transcription-book",
    schema: bookSchema,
    ...callerAccess,
    agent: { expose: false },
    // The amount is never taken from the payload, only from bytes the socket counted itself, so
    // a rate limit protects nothing here. It would hurt: a user posting foreign tickets could
    // exhaust the bucket and stop their own running session from booking.
    rateLimit: {
      disabled: true,
      reason: "amount_is_server_measured",
    },
    handler: async (event, ctx): Promise<WriteResult<{ readonly exhausted: boolean }>> => {
      const payload = event.payload;
      const entry = findLiveTranscription(payload.ticket, {
        tenantId: event.user.tenantId,
        userId: event.user.id,
      });
      if (!entry) return failUnprocessable(AGENT_REASONS.liveTranscribeUnavailable);
      const measuredSeconds = entry.measuredBytes / PCM_BYTES_PER_SECOND;
      const dueSeconds =
        (payload.final === true ? Math.ceil(measuredSeconds) : Math.floor(measuredSeconds)) -
        entry.bookedSeconds;
      const seconds = Math.max(0, dueSeconds);
      // Claimed before the await: a periodic booking and the close booking can run at once and
      // must not both book the same seconds.
      entry.bookedSeconds += seconds;
      try {
        const result = await entry.bookSeconds(ctx, seconds);
        return { isSuccess: true, data: { exhausted: result.exhausted } };
      } catch (err) {
        entry.bookedSeconds -= seconds;
        throw err;
      } finally {
        if (payload.final === true) await entry.releaseReservation(ctx);
      }
    },
  });
}
