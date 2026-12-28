// The live-dictation socket: PCM16 chunks in, partial texts and one final text out. One
// dictation per connection; the upstream session lives exactly as long as the socket.
//
// Wire protocol, server -> client (JSON text frames):
//   {type:"ready", maxSeconds}
//   {type:"partial", text}                       full text so far
//   {type:"final", text, language?, durationSeconds, reason?}   reason: "limit" | "max-duration"
//   {type:"error", reason}                       reason is an AGENT_REASONS value; the socket then closes 4000
// Client -> server: binary PCM16 mono little-endian at TRANSCRIBE_STREAM_SAMPLE_RATE, or {type:"stop"}.
// Audio is never stored or logged.

import type { TranscribeStreamSession } from "@cosmicdrift/kumiko-ai-foundation";
import type {
  WebSocketConnection,
  WebSocketRouteDefinition,
} from "@cosmicdrift/kumiko-framework/engine/types";
import * as z from "zod";
import {
  LIVE_TRANSCRIBE_BOOK_INTERVAL_SECONDS,
  LIVE_TRANSCRIBE_BOOK_QN,
  LIVE_TRANSCRIBE_CLOSE_APP_ERROR,
  LIVE_TRANSCRIBE_IDLE_TIMEOUT_MS,
  LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER,
  LIVE_TRANSCRIBE_RESERVE_QN,
  LIVE_TRANSCRIBE_START_QN,
  LIVE_TRANSCRIBE_WS_PATH,
  type LiveTranscribeEndReason,
  TRANSCRIBE_LANGUAGE_PATTERN,
} from "./constants.ts";
import { isTranscriptionBudgetExceeded } from "./lib/transcription-quota.ts";
import {
  addMeasuredBytes,
  PCM_BYTES_PER_SECOND,
  releaseLiveTranscription,
  takeLiveTranscription,
} from "./live-transcription.ts";
import { AGENT_REASONS, type AgentReason } from "./types.ts";

const MAX_CHUNK_BYTES = 64 * 1024;
const NORMAL_CLOSE = 1000;
// Audio is measured in bytes, so a client sending tiny chunks slowly stays under maxSeconds and
// keeps resetting the idle timer. The wall clock ends such a session regardless.
const DEADLINE_GRACE_MS = 30_000;

const controlMessageSchema = z.object({ type: z.literal("stop") });
const startResultSchema = z.object({ ticket: z.string(), maxSeconds: z.number() });
const reserveResultSchema = z.object({ maxSeconds: z.number() });
const bookResultSchema = z.object({ exhausted: z.boolean() });

export type LiveTranscriptionRouteOptions = {
  readonly idleTimeoutMs?: number;
  /** Wall-clock slack on top of maxSeconds before the session is cut off. */
  readonly deadlineGraceMs?: number;
};

export function buildLiveTranscriptionRoute(
  options: LiveTranscriptionRouteOptions = {},
): WebSocketRouteDefinition {
  const idleTimeoutMs = options.idleTimeoutMs ?? LIVE_TRANSCRIBE_IDLE_TIMEOUT_MS;
  const deadlineGraceMs = options.deadlineGraceMs ?? DEADLINE_GRACE_MS;
  return {
    path: LIVE_TRANSCRIBE_WS_PATH,
    maxConnectionsPerUser: LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER,
    maxMessageBytes: MAX_CHUNK_BYTES,
    connect: (c, deps) => {
      const language = c.req.query("language");
      if (language !== undefined && !TRANSCRIBE_LANGUAGE_PATTERN.test(language)) {
        return Response.json({ error: { code: "invalid_language" } }, { status: 400 });
      }
      const owner = { tenantId: deps.user.tenantId, userId: deps.user.id };

      let ticket: string | undefined;
      let session: TranscribeStreamSession | undefined;
      let maxSeconds = 0;
      let measuredBytes = 0;
      let nextBookAtSeconds = LIVE_TRANSCRIBE_BOOK_INTERVAL_SECONDS;
      let ready = false;
      let finalizing = false;
      let finalBookingInFlight: Promise<boolean> | undefined;
      let openInFlight: Promise<void> | undefined;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

      const sendEvent = (
        connection: WebSocketConnection,
        event: Readonly<Record<string, unknown>>,
      ) => {
        if (!connection.signal.aborted) connection.send(JSON.stringify(event));
      };

      const clearIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      };
      const clearTimers = () => {
        clearIdle();
        clearTimeout(deadlineTimer);
        deadlineTimer = undefined;
      };

      const fail = (connection: WebSocketConnection, reason: AgentReason) => {
        clearTimers();
        ready = false;
        sendEvent(connection, { type: "error", reason });
        connection.close(LIVE_TRANSCRIBE_CLOSE_APP_ERROR, reason);
      };

      const book = async (isFinal: boolean): Promise<boolean> => {
        if (ticket === undefined) return false;
        try {
          const result = await deps.write(LIVE_TRANSCRIBE_BOOK_QN, { ticket, final: isFinal });
          if (!result.isSuccess) return true;
          return bookResultSchema.safeParse(result.data).data?.exhausted ?? true;
        } catch {
          // A booking that cannot be made ends the session: carrying on would hand out
          // unmetered audio. The book handler rolls back on failure, so the seconds stay due and
          // the close booking retries them.
          return true;
        }
      };

      // Every caller awaits the same booking: onClose must not release the ticket while the
      // booking that finalize started is still on its way to the book handler.
      const finalBooking = async () => {
        finalBookingInFlight ??= book(true);
        await finalBookingInFlight;
      };

      const finalize = async (
        connection: WebSocketConnection,
        reason?: LiveTranscribeEndReason,
      ) => {
        // skip: already finalizing, or no session was opened
        if (finalizing || !session) return;
        finalizing = true;
        ready = false;
        clearTimers();
        try {
          const result = await session.finish();
          // skip: socket is gone; onClose does the final booking
          if (connection.signal.aborted) return;
          await finalBooking();
          sendEvent(connection, {
            type: "final",
            text: result.text,
            ...(result.language !== undefined && { language: result.language }),
            durationSeconds: measuredBytes / PCM_BYTES_PER_SECOND,
            ...(reason !== undefined && { reason }),
          });
          connection.close(NORMAL_CLOSE);
        } catch {
          // The provider's message can echo the request: never relay it.
          await finalBooking();
          fail(connection, AGENT_REASONS.transcribeFailed);
        }
      };

      const armIdleTimer = (connection: WebSocketConnection) => {
        clearIdle();
        idleTimer = setTimeout(() => void finalize(connection), idleTimeoutMs);
      };

      // Reserves only after the socket took the ticket, so a start without a socket holds nothing.
      // Aborted paths leave cleanup to onClose, whose final booking returns the reservation.
      const openSession = async (connection: WebSocketConnection) => {
        let parsed: ReturnType<typeof startResultSchema.safeParse> | undefined;
        try {
          const started = await deps.write(LIVE_TRANSCRIBE_START_QN, {});
          // Only the used-up seconds budget gets its own reason: the client must not fall back
          // to the recorder, which books the same budget.
          if (isTranscriptionBudgetExceeded(started)) {
            fail(connection, AGENT_REASONS.transcriptionQuotaExhausted);
            // skip: client was told and the socket closed
            return;
          }
          parsed = started.isSuccess ? startResultSchema.safeParse(started.data) : undefined;
        } catch {
          parsed = undefined;
        }
        if (!parsed?.success) {
          fail(connection, AGENT_REASONS.liveTranscribeUnavailable);
          // skip: client was told and the socket closed
          return;
        }
        ticket = parsed.data.ticket;
        // onClose can have run during the await above, before this closure knew the ticket.
        // skip: socket closed during start; nothing to serve
        if (connection.signal.aborted) return;
        const entry = takeLiveTranscription(ticket, owner);
        if (!entry) {
          fail(connection, AGENT_REASONS.liveTranscribeUnavailable);
          // skip: ticket unusable; client was told and the socket closed
          return;
        }
        let reserved: ReturnType<typeof reserveResultSchema.safeParse> | undefined;
        try {
          const reservation = await deps.write(LIVE_TRANSCRIBE_RESERVE_QN, { ticket });
          if (isTranscriptionBudgetExceeded(reservation)) {
            fail(connection, AGENT_REASONS.transcriptionQuotaExhausted);
            // skip: client was told and the socket closed
            return;
          }
          reserved = reservation.isSuccess
            ? reserveResultSchema.safeParse(reservation.data)
            : undefined;
        } catch {
          reserved = undefined;
        }
        if (!reserved?.success) {
          fail(connection, AGENT_REASONS.liveTranscribeUnavailable);
          // skip: client was told and the socket closed
          return;
        }
        maxSeconds = reserved.data.maxSeconds;
        try {
          session = await entry.provider.openStream({
            ...(language !== undefined && { language }),
            signal: connection.signal,
            onPartial: (text) => sendEvent(connection, { type: "partial", text }),
            onError: () => fail(connection, AGENT_REASONS.transcribeFailed),
          });
        } catch {
          fail(connection, AGENT_REASONS.transcribeFailed);
          // skip: client was told and the socket closed
          return;
        }
        // skip: socket closed while opening the upstream session; onClose closes it
        if (connection.signal.aborted) return;
        ready = true;
        sendEvent(connection, { type: "ready", maxSeconds });
        armIdleTimer(connection);
        deadlineTimer = setTimeout(
          () => void finalize(connection, "max-duration"),
          maxSeconds * 1000 + deadlineGraceMs,
        );
      };

      return {
        onOpen: (connection) => {
          openInFlight = openSession(connection);
          return openInFlight;
        },

        onMessage: async (data, connection) => {
          // skip: not ready yet, or the dictation already ended
          if (!ready || !session) return;
          if (typeof data === "string") {
            let message: unknown;
            try {
              message = JSON.parse(data);
            } catch {
              message = undefined;
            }
            if (controlMessageSchema.safeParse(message).success) await finalize(connection);
            else fail(connection, AGENT_REASONS.transcribeFailed);
            // skip: control message handled
            return;
          }
          if (data.length % 2 !== 0 || ticket === undefined) {
            fail(connection, AGENT_REASONS.transcribeFailed);
            // skip: bad chunk; client was told and the socket closed
            return;
          }
          measuredBytes += data.length;
          addMeasuredBytes(ticket, data.length);
          session.appendAudio(data);
          armIdleTimer(connection);

          const measuredSeconds = Math.floor(measuredBytes / PCM_BYTES_PER_SECOND);
          if (measuredSeconds >= nextBookAtSeconds) {
            nextBookAtSeconds =
              (Math.floor(measuredSeconds / LIVE_TRANSCRIBE_BOOK_INTERVAL_SECONDS) + 1) *
              LIVE_TRANSCRIBE_BOOK_INTERVAL_SECONDS;
            const exhausted = await book(false);
            // skip: socket closed or dictation finalizing during the booking
            if (connection.signal.aborted || finalizing) return;
            if (exhausted) {
              await finalize(connection, "limit");
              // skip: finalized because the budget is used up
              return;
            }
          }
          if (measuredBytes / PCM_BYTES_PER_SECOND >= maxSeconds) {
            await finalize(connection, "max-duration");
          }
        },

        onClose: async () => {
          clearTimers();
          ready = false;
          // Waits for the open in flight: it may still set the session and the ticket that the
          // final booking needs.
          await openInFlight;
          clearTimers();
          session?.close();
          // The booking that finalize started must land before the ticket is released. Booking
          // again covers its failure and otherwise finds nothing left to book.
          await finalBookingInFlight;
          await book(true);
          if (ticket !== undefined) releaseLiveTranscription(ticket);
        },
      };
    },
  };
}
