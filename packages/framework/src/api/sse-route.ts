import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import type { OwnershipMap } from "@cosmicdrift/kumiko-types/ownership";
import {
  SEARCH_INDEXED_EVENT_TYPE,
  SOURCE_CHANGED_EVENT_TYPE,
} from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { hasAccess } from "../engine/access.ts";
import { tenantChannel } from "../engine/constants.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { stringifyJson } from "../utils/safe-json.ts";

import { Routes } from "./api-constants.ts";
import { getAuthTokenExpiry, getStaleCredentialCode, getUser } from "./auth-middleware.ts";
import { clearSessionCookies, getSessionCookies } from "./session-cookies.ts";
import { accessInvalidationCredentialFor, type SseBroker, type SseEvent } from "./sse-broker.ts";
import type { SseRowSource } from "./sse-row-source.ts";
import {
  parseSharedAnswerRequest,
  type SharedAnswers,
  SSE_MAX_SHARED_ANSWERS_PER_CONNECTION,
} from "./sse-shared-answers.ts";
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

// Entity events carry aggregateType in data (live-signal-consumer.ts's SSE-broadcast
// consumer) — the wire frame is named after the entity so the client can
// wire a single listener per entity instead of one per verb. Non-entity
// events (e.g. channel-in-app:event:delivered) have no aggregateType and
// keep their event.type as the frame name.
function isEntityEventData(data: Record<string, unknown>): data is { aggregateType: string } {
  return typeof data["aggregateType"] === "string";
}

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

type AnonymousEntitySignalWire = {
  readonly aggregateType: string;
  readonly eventType: string;
  readonly createdAt: unknown;
};

type EntitySignalWire = AnonymousEntitySignalWire & {
  readonly id: unknown;
  readonly version: unknown;
  // Bundled frame (many changed rows): names the rows, carries none.
  readonly ids?: readonly string[];
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

// These frames are not one row's change, so a row load would only repeat work the index or source already did.
function isRowlessEventType(eventType: string): boolean {
  return (
    eventType === SEARCH_INDEXED_EVENT_TYPE ||
    eventType === SOURCE_CHANGED_EVENT_TYPE ||
    eventType.endsWith(".deleted")
  );
}

// Whitelist, never a spread: the wire frame is a signal without field
// values even if a broker or pusher put a payload into event.data.
function toEntitySignalWire(
  event: SseEvent,
  data: { aggregateType: string } & Record<string, unknown>,
): EntitySignalWire {
  return {
    id: data["id"],
    aggregateType: data.aggregateType,
    eventType: event.type,
    version: data["version"],
    createdAt: data["createdAt"],
    ...(isStringArray(data["ids"]) && { ids: data["ids"] }),
  };
}

// The signal covers every row of the entity, including rows the anonymous
// query hides, so id and version would leak which hidden rows exist and
// change. Anonymous clients refetch the whole query anyway.
function toAnonymousEntitySignalWire(
  event: SseEvent,
  data: { aggregateType: string } & Record<string, unknown>,
): AnonymousEntitySignalWire {
  return {
    aggregateType: data.aggregateType,
    eventType: event.type,
    createdAt: data["createdAt"],
  };
}

// The tenant channel fans out to every member, so a frame without an entity
// (e.g. channel-in-app:event:delivered) reaches only its addressee; a frame
// lacking userId is dropped (fail-closed).
function isAddressedTo(event: SseEvent, userId: string): boolean {
  const addressee = event.data["userId"];
  return typeof addressee === "string" && addressee === userId;
}

type SignalDetail = "identified" | "anonymous" | "none";

// A role-gated rule means every holder may read every row, so id and version leak nothing.
// An openToAll rule leaves row visibility to the handler (e.g. an owner check on form drafts),
// which the signal cannot know: such a connection only learns that the entity changed.
function entitySignalDetail(
  user: SessionUser,
  aggregateType: string,
  options: SseRouteOptions,
): SignalDetail {
  if (isAnonymousSessionUser(user)) {
    return options.anonymousLiveEntities.has(aggregateType) ? "anonymous" : "none";
  }
  const granting = (options.entityReadAccess.get(aggregateType) ?? []).filter((rule) =>
    hasAccess(user, rule),
  );
  if (granting.length === 0) return "none";
  if (!granting.some((rule) => "roles" in rule)) return "anonymous";
  return readsEveryRow(user, options.entityRowReadMaps?.get(aggregateType))
    ? "identified"
    : "anonymous";
}

// Mirrors buildOwnershipClause: without a map every row is visible, otherwise only a role mapped to "all" sees them all.
function readsEveryRow(user: SessionUser, rowReadMap: OwnershipMap | undefined): boolean {
  if (rowReadMap === undefined) return true;
  return user.roles.some((role) => rowReadMap[role] === "all");
}

type SseWireFrame = {
  readonly name: string;
  readonly data: unknown;
  // Set only for a frame whose connection may receive the changed row with it.
  readonly rowRequest?: { readonly id: string; readonly version: unknown };
};

function decideWireFrame(
  event: SseEvent,
  user: SessionUser,
  options: SseRouteOptions,
): SseWireFrame | undefined {
  const data = event.data;
  if (isEntityEventData(data)) {
    // skip: connections only get signals for entities a query lets their roles read
    const detail = entitySignalDetail(user, data.aggregateType, options);
    if (detail === "none") return undefined;
    const signal =
      detail === "anonymous"
        ? toAnonymousEntitySignalWire(event, data)
        : toEntitySignalWire(event, data);
    const id = event.data["id"];
    if (
      detail === "identified" &&
      typeof id === "string" &&
      !isRowlessEventType(event.type) &&
      options.rowSource?.mayCarryRow(user, data.aggregateType) === true
    ) {
      return {
        name: data.aggregateType,
        data: signal,
        rowRequest: { id, version: event.data["version"] },
      };
    }
    return { name: data.aggregateType, data: signal };
  }
  // skip: frames without an entity belong to their addressee only
  if (!isAddressedTo(event, user.id)) return undefined;
  return { name: event.type, data };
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
      return c.json(
        {
          error: {
            code: "sse_invalid_answers",
            httpStatus: 400,
            message: `answers must name at most ${SSE_MAX_SHARED_ANSWERS_PER_CONNECTION} queries that publish shared answers`,
          },
        },
        400,
      );
    }
    // Channel is server-derived from authenticated user — never trust client input.
    // Allowing ?channel=... would let any authenticated user subscribe to other tenants' feeds.
    const channel = tenantChannel(user.tenantId);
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
      return c.json(
        {
          error: {
            code: "sse_connection_limit",
            httpStatus: 429,
            message: "too many open SSE connections for this user",
          },
        },
        429,
      );
    }

    return streamSSE(c, async (stream) => {
      try {
        if (staleCredentialCode !== undefined) {
          await stream.writeSSE({
            event: SESSION_ENDED_SSE_EVENT,
            data: JSON.stringify({ code: staleCredentialCode }),
          });
        }
        let resolveEnded!: () => void;
        const ended = new Promise<void>((resolve) => {
          resolveEnded = resolve;
        });
        const closeStream = () => {
          resolveEnded();
          void stream.close();
        };

        let pendingWrites = 0;
        let lastProgressAt = now();
        const isStalled = () =>
          pendingWrites > 0 && now() - lastProgressAt > SSE_STALLED_CLIENT_TIMEOUT_MS;
        // Pings go through the same accounting: an awaited ping would block on a client that
        // stopped reading, and the stall check below would never run again.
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
        // Frames of one entity wait for an earlier frame of that entity whose row is still loading,
        // so a connection never sees a newer change of an entity before an older one.
        const loadingByEntity = new Map<string, { tail: Promise<void>; pending: number }>();
        const emitInOrder = (frame: SseWireFrame): void => {
          const loading = loadingByEntity.get(frame.name);
          const waitsForEarlierFrame = loading !== undefined && loading.pending > 0;
          const rowSource = options.rowSource;
          if (frame.rowRequest === undefined && !waitsForEarlierFrame) {
            emitFrame(frame.name, frame.data);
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
                row !== undefined && isPlainObject(frame.data)
                  ? { ...frame.data, row }
                  : frame.data;
              emitFrame(frame.name, withRow, frame.data);
            })
            .catch(closeStream)
            .finally(() => {
              entry.pending -= 1;
              if (entry.pending === 0) loadingByEntity.delete(frame.name);
            });
        };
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
          options.sharedAnswers !== undefined && askedAnswers.queries.length > 0
            ? options.sharedAnswers.attach(user.tenantId, askedAnswers.queries, emitSerializedFrame)
            : () => {};
        const unsubscribeAccessInvalidation = broker.subscribeAccessInvalidation(
          user.id,
          closeStream,
          accessInvalidationCredentialFor(user),
        );

        const expiryTimer = scheduleTokenExpiry(tokenExpiresAtSec, closeStream);

        let released = false;
        const release = () => {
          // skip: onAbort and the finally block both release, the second call is a no-op
          if (released) return;
          released = true;
          // A client disconnect must also wake the heartbeat sleep, not only a server close.
          resolveEnded();
          clearTimeout(expiryTimer);
          broker.removeClient(channel, clientId);
          detachSharedAnswers();
          unsubscribeAccessInvalidation();
        };

        stream.onAbort(release);

        // Keep the connection alive with a heartbeat — see SSE_HEARTBEAT_INTERVAL_MS
        // for the layer-by-layer rationale for the 15 s cadence.
        try {
          while (!stream.closed && !stream.aborted) {
            if (isStalled()) {
              stream.abort();
              break;
            }
            writeTracked("ping", "");
            await Promise.race([stream.sleep(SSE_HEARTBEAT_INTERVAL_MS), ended]);
          }
        } finally {
          release();
        }
      } finally {
        releaseConnectionSlot();
      }
    });
  });

  return route;
}
