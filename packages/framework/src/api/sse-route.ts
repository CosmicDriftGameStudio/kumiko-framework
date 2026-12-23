import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import type { OwnershipMap } from "@cosmicdrift/kumiko-types/ownership";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { type Context, Hono } from "hono";
import { type SSEStreamingApi, streamSSE } from "hono/streaming";
import { tenantChannel } from "../engine/constants.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { stringifyJson } from "../utils/safe-json.ts";

import { Routes } from "./api-constants.ts";
import { getAuthTokenExpiry, getStaleCredentialCode, getUser } from "./auth-middleware.ts";
import { clearSessionCookies, getSessionCookies } from "./session-cookies.ts";
import { accessInvalidationCredentialFor, type SseBroker } from "./sse-broker.ts";
import type { SseRowSource } from "./sse-row-source.ts";
import {
  parseSharedAnswerRequest,
  type SharedAnswers,
  SSE_MAX_SHARED_ANSWERS_PER_CONNECTION,
} from "./sse-shared-answers.ts";
import { decideWireFrame, type SseWireFrame } from "./sse-wire-frame.ts";
import { scheduleTokenExpiry } from "./token-expiry-timer.ts";
import { createWebSocketConnectionLimiter } from "./websocket-route.ts";

/**
 * Heartbeat cadence for SSE streams.
 *
 * Must stay below every realistic idle timeout in the hop-by-hop layers;
 * otherwise one of them terminates the connection and the browser reports
 * ERR_HTTP2_PROTOCOL_ERROR. Known limits:
 *   - Bun.serve default: 10 s (disabled locally via idleTimeout: 0,
 *     but the cadence also conforms without that override)
 *   - Caddy reverse_proxy: no default timeout for SSE (auto-detects
 *     via Content-Type), but long-lived idle streams may be closed by
 *     connection tracking
 *   - Cloudflare Edge: 100 s
 *   - AWS ALB: 60 s
 *
 * 15 s is comfortably below all of these. The server-side cost is marginal
 * (1 frame per client every 15 s).
 *
 * The spec test in __tests__/sse-route-spec.test.ts pins this value to
 * prevent accidentally increasing it.
 */
export const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

// First frame on a stream that was downgraded to anonymous because the browser's auth
// cookie is stale. A downgraded stream answers 200, so EventSource never reports the
// session end by itself.
const SESSION_ENDED_SSE_EVENT = "session-ended";

// A broadcast batch legitimately queues many frames at once, so a client is dropped for
// making no progress, not for queue depth.
export const SSE_STALLED_CLIENT_TIMEOUT_MS = SSE_HEARTBEAT_INTERVAL_MS;

// Memory backstop only: a client that still makes progress but queues this many frames is dropped.
export const SSE_MAX_PENDING_WRITES_PER_CLIENT = 10_000;

export const SSE_MAX_CONNECTIONS_PER_USER = 10;

export type SseRouteOptions = {
  readonly anonymousLiveEntities: ReadonlySet<string>;
  readonly entityReadAccess: ReadonlyMap<string, readonly AccessRule[]>;
  readonly entityRowReadMaps?: ReadonlyMap<string, OwnershipMap>;
  // Absent: every entity frame stays a signal.
  readonly rowSource?: SseRowSource;
  // Absent: `?answers=` is refused for every name.
  readonly sharedAnswers?: SharedAnswers;
  readonly now?: () => number;
};

function rejectSse(c: Context, httpStatus: 400 | 429, code: string, message: string) {
  return c.json({ error: { code, httpStatus, message } }, httpStatus);
}

export function createSseRoute(broker: SseBroker, options: SseRouteOptions) {
  const now = options.now ?? Date.now;
  const route = new Hono();
  // ponytail: per-process count, so the cap is per pod; a cluster-wide cap needs a shared counter (Redis).
  const connectionLimiter = createWebSocketConnectionLimiter();

  route.get(Routes.sse, async (c) => {
    const user = getUser(c);
    const askedAnswers = parseSharedAnswerRequest(c.req.query("answers"), options.sharedAnswers);
    if (!askedAnswers.ok) {
      return rejectSse(
        c,
        400,
        "sse_invalid_answers",
        `answers must name at most ${SSE_MAX_SHARED_ANSWERS_PER_CONNECTION} queries that publish shared answers`,
      );
    }
    // JWT expiry raises no access-invalidation event, so the stream must end
    // itself when the token it was opened with expires.
    const tokenExpiresAtSec = getAuthTokenExpiry(c);
    const staleCredentialCode = getStaleCredentialCode(c);
    // JS cannot remove the HttpOnly auth cookie, so the response does.
    if (staleCredentialCode !== undefined) clearSessionCookies(c, getSessionCookies(c));

    // Anonymous viewers all share one user id, so a per-user cap would throttle every public viewer of a
    // tenant together; their limit belongs to the ingress.
    const releaseConnectionSlot = isAnonymousSessionUser(user)
      ? () => {}
      : connectionLimiter.tryAcquire(`${user.tenantId}\n${user.id}`, SSE_MAX_CONNECTIONS_PER_USER);
    if (!releaseConnectionSlot) {
      return rejectSse(
        c,
        429,
        "sse_connection_limit",
        "too many open SSE connections for this user",
      );
    }

    return streamSSE(c, async (stream) => {
      try {
        await serveSseStream(stream, {
          broker,
          options,
          now,
          user,
          sharedQueries: askedAnswers.queries,
          tokenExpiresAtSec,
          staleCredentialCode,
        });
      } finally {
        releaseConnectionSlot();
      }
    });
  });

  return route;
}

type SseConnection = {
  readonly broker: SseBroker;
  readonly options: SseRouteOptions;
  readonly now: () => number;
  readonly user: SessionUser;
  readonly sharedQueries: readonly string[];
  readonly tokenExpiresAtSec: number | undefined;
  readonly staleCredentialCode: string | undefined;
};

// Resolves once the stream is over; everything the connection subscribed to is released by then.
async function serveSseStream(stream: SSEStreamingApi, connection: SseConnection): Promise<void> {
  const { staleCredentialCode } = connection;
  if (staleCredentialCode !== undefined) {
    await stream.writeSSE({
      event: SESSION_ENDED_SSE_EVENT,
      data: JSON.stringify({ code: staleCredentialCode }),
    });
  }
  const { promise: ended, resolve: resolveEnded } = Promise.withResolvers<void>();
  const closeStream = () => {
    resolveEnded();
    void stream.close();
  };
  const writer = createFrameWriter(stream, connection.now, closeStream);
  const unsubscribe = subscribeStream(stream, connection, writer, closeStream);

  let released = false;
  const release = () => {
    // skip: onAbort and the finally block both release, the second call is a no-op
    if (released) return;
    released = true;
    // A client disconnect must also wake the heartbeat sleep, not only a server close.
    resolveEnded();
    unsubscribe();
  };

  stream.onAbort(release);

  // Keep the connection alive with a heartbeat — see SSE_HEARTBEAT_INTERVAL_MS
  // for the layer-by-layer rationale for the 15 s cadence.
  try {
    while (!stream.closed && !stream.aborted) {
      if (writer.isStalled()) {
        stream.abort();
        break;
      }
      writer.writeTracked("ping", "");
      await Promise.race([stream.sleep(SSE_HEARTBEAT_INTERVAL_MS), ended]);
    }
  } finally {
    release();
  }
}

function createFrameWriter(stream: SSEStreamingApi, now: () => number, closeStream: () => void) {
  let pendingWrites = 0;
  let lastProgressAt = now();
  const isStalled = () =>
    pendingWrites > 0 && now() - lastProgressAt > SSE_STALLED_CLIENT_TIMEOUT_MS;
  // Pings go through the same accounting: an awaited ping would block on a client that
  // stopped reading, and the stall check would never run again.
  const writeTracked = (event: string, data: string): void => {
    if (pendingWrites === 0) lastProgressAt = now();
    pendingWrites += 1;
    stream
      .writeSSE({ event, data })
      .catch(closeStream)
      .finally(() => {
        pendingWrites -= 1;
        lastProgressAt = now();
      });
  };
  const mayWriteFrame = (): boolean => {
    // skip: the stream was torn down while the row was loading
    if (stream.aborted || stream.closed) return false;
    if (pendingWrites >= SSE_MAX_PENDING_WRITES_PER_CLIENT || isStalled()) {
      // abort (not close) cancels the pending writes; close would queue behind them
      stream.abort();
      // skip: this client is gone, the frame has no audience
      return false;
    }
    return true;
  };
  const emitSerializedFrame = (name: string, body: string): void => {
    if (mayWriteFrame()) writeTracked(name, body);
  };
  const emitFrame = (name: string, data: unknown, fallback?: unknown): void => {
    if (!mayWriteFrame()) return;
    let body: string;
    try {
      body = stringifyJson(data);
    } catch (err) {
      // A row that cannot be serialised must not end the stream: the plain signal still tells the list to refetch.
      if (fallback === undefined) throw err;
      body = stringifyJson(fallback);
    }
    writeTracked(name, body);
  };
  return { isStalled, writeTracked, emitSerializedFrame, emitFrame };
}

// Frames of one entity wait for an earlier frame of that entity whose row is still loading,
// so a connection never sees a newer change of an entity before an older one.
function createOrderedEmitter(
  stream: SSEStreamingApi,
  { user, options }: SseConnection,
  writer: ReturnType<typeof createFrameWriter>,
  closeStream: () => void,
): (frame: SseWireFrame) => void {
  const loadingByEntity = new Map<string, { tail: Promise<void>; pending: number }>();
  return (frame) => {
    const loading = loadingByEntity.get(frame.name);
    const waitsForEarlierFrame = loading !== undefined && loading.pending > 0;
    const rowSource = options.rowSource;
    if (frame.rowRequest === undefined && !waitsForEarlierFrame) {
      writer.emitFrame(frame.name, frame.data);
      return;
    }
    const entry = loading ?? { tail: Promise.resolve(), pending: 0 };
    loadingByEntity.set(frame.name, entry);
    if (entry.pending >= SSE_MAX_PENDING_WRITES_PER_CLIENT) {
      // skip: a client that queues this many unsent frames is dropped like one that stopped reading
      stream.abort();
      return;
    }
    const rowLoad =
      frame.rowRequest !== undefined && rowSource !== undefined
        ? rowSource.loadRow(user, frame.name, frame.rowRequest.id, frame.rowRequest.version)
        : Promise.resolve(undefined);
    entry.pending += 1;
    entry.tail = entry.tail
      .then(() => rowLoad)
      .then((row) => {
        const withRow =
          row !== undefined && isPlainObject(frame.data) ? { ...frame.data, row } : frame.data;
        writer.emitFrame(frame.name, withRow, frame.data);
      })
      .catch(closeStream)
      .finally(() => {
        entry.pending -= 1;
        if (entry.pending === 0) loadingByEntity.delete(frame.name);
      });
  };
}

// The returned function undoes every subscription of this stream.
function subscribeStream(
  stream: SSEStreamingApi,
  connection: SseConnection,
  writer: ReturnType<typeof createFrameWriter>,
  closeStream: () => void,
): () => void {
  const { broker, options, user, sharedQueries } = connection;
  // Channel is server-derived from authenticated user — never trust client input.
  // Allowing ?channel=... would let any authenticated user subscribe to other tenants' feeds.
  const channel = tenantChannel(user.tenantId);
  const emitInOrder = createOrderedEmitter(stream, connection, writer, closeStream);
  const clientId = broker.addClient(
    channel,
    (event) => {
      // skip: the stream is already being torn down
      if (stream.aborted || stream.closed) return;
      // The broker loops over all clients synchronously: one bad client must not stop the others.
      try {
        const frame = decideWireFrame(event, user, options);
        // skip: decideWireFrame withholds frames this user must not see
        if (!frame) return;
        emitInOrder(frame);
      } catch {
        // skip: an unserializable frame ends this client's stream, not the broadcast
        closeStream();
      }
    },
    closeStream,
  );
  const detachSharedAnswers =
    options.sharedAnswers !== undefined && sharedQueries.length > 0
      ? options.sharedAnswers.attach(user.tenantId, sharedQueries, writer.emitSerializedFrame)
      : () => {};
  const unsubscribeAccessInvalidation = broker.subscribeAccessInvalidation(
    user.id,
    closeStream,
    accessInvalidationCredentialFor(user),
  );
  const expiryTimer = scheduleTokenExpiry(connection.tokenExpiresAtSec, closeStream);

  return () => {
    clearTimeout(expiryTimer);
    broker.removeClient(channel, clientId);
    detachSharedAnswers();
    unsubscribeAccessInvalidation();
  };
}
