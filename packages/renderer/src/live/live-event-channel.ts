import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { isSessionEndedError } from "../session/session-ended.tsx";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEvent,
  type LiveEventSubscriber,
} from "../sse/live-events.tsx";

// Transport-neutral connection logic of the live channel: subscribers, lazy connect,
// resync on EVERY open (a list loads page 1 in parallel with the connection setup, and
// frames may be lost during a gap), stall watchdog, reconnect with backoff, session end.
// The transport (EventSource on the web, XMLHttpRequest on native) only moves frames.

export type LiveEventTimers = {
  /** Schedules the callback and returns a function that cancels it. */
  readonly set: (callback: () => void, delayMs: number) => () => void;
};

export const RECONNECT_BASE_DELAY_MS = 1_000;
export const RECONNECT_MAX_DELAY_MS = 30_000;

// Two missed server heartbeats (15 s each, SSE_HEARTBEAT_INTERVAL_MS in framework sse-route.ts).
// A KEDA interceptor can leave the stream hanging without an `error` event (kedacore/http-add-on#1803).
export const SSE_STALL_TIMEOUT_MS = 30_000;

export const PING_FRAME = "ping";
export const SESSION_ENDED_FRAME = "session-ended";

export type LiveStreamHandlers = {
  readonly onOpen: () => void;
  /** Every frame by wire name, `ping` and `session-ended` included. */
  readonly onFrame: (name: string, data: string) => void;
  /** The stream is over and the transport will not retry by itself. */
  readonly onClosed: (reason: { readonly sessionEnded: boolean }) => void;
};

export type LiveStream = {
  readonly close: () => void;
  /** EventSource delivers only frame names it was told about; other transports ignore this. */
  readonly expectFrame?: (name: string) => void;
};

/** Returns undefined when this environment has no transport. */
export type LiveStreamTransport = (handlers: LiveStreamHandlers) => LiveStream | undefined;

/** "ended": the server refused the renewal or there is nothing to renew with. */
export type LiveSessionRenewal = "renewed" | "unreachable" | "ended";

export type LiveEventChannelOptions = {
  readonly transport: LiveStreamTransport;
  /** Fires once per connection when the session ended: refused handshake or `session-ended` frame. */
  readonly onSessionEnded?: () => void;
  /** Asked before `onSessionEnded`: "renewed" reconnects at once with the new token, "unreachable" waits for the next reconnect. A second refusal before the stream opened ends the session. */
  readonly renewSession?: () => Promise<LiveSessionRenewal>;
  /** Reconnect-timer seam; defaults to the global setTimeout/clearTimeout. */
  readonly timers?: LiveEventTimers;
  /** Stall-watchdog timer seam; defaults to the global setTimeout/clearTimeout. */
  readonly stallTimers?: LiveEventTimers;
  /** Jitter source in [0, 1); defaults to Math.random. */
  readonly random?: () => number;
  /** Clock for synthetic resync events; defaults to Date.now. */
  readonly now?: () => number;
  /** Fires when the device reports it is back online and ends the backoff wait. */
  readonly networkOnline?: (listener: () => void) => () => void;
};

type EntitySubscriber = {
  readonly entityName: string;
  readonly listener: (event: LiveEvent) => void;
};

type Connection = { stream: LiveStream | undefined };

const defaultTimers: LiveEventTimers = {
  set: (callback, delayMs) => {
    const handle = setTimeout(callback, delayMs);
    return () => clearTimeout(handle);
  },
};

// Equal jitter: half the exponential delay is fixed, half random, so a server
// restart doesn't make every client reconnect in the same instant.
export function reconnectDelayMs(attempt: number, random: number): number {
  const ceiling = Math.min(RECONNECT_MAX_DELAY_MS, RECONNECT_BASE_DELAY_MS * 2 ** attempt);
  return Math.floor(ceiling / 2 + (random * ceiling) / 2);
}

function sessionEndedFrameCode(data: string): string | undefined {
  try {
    const code = propertyOf(JSON.parse(data), "code");
    return typeof code === "string" ? code : undefined;
  } catch {
    // skip: malformed frame, not evidence of a session end
    return undefined;
  }
}

export function createLiveEventChannel(options: LiveEventChannelOptions): LiveEventSubscriber {
  const { transport, onSessionEnded } = options;
  const timers = options.timers ?? defaultTimers;
  const stallTimers = options.stallTimers ?? defaultTimers;
  const networkOnline = options.networkOnline ?? (() => () => {});
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  const subscribers = new Set<EntitySubscriber>();
  let active: Connection | undefined;
  const wiredEntities = new Set<string>();
  let cancelReconnect: (() => void) | undefined;
  let reconnectAttempt = 0;
  let cancelStallWatchdog: (() => void) | undefined;
  // One renewal per refused connection chain; an open stream proves the token and resets it.
  let renewedSinceOpen = false;

  const disarmStallWatchdog = (): void => {
    cancelStallWatchdog?.();
    cancelStallWatchdog = undefined;
  };

  const armStallWatchdog = (connection: Connection): void => {
    // skip: a frame from a connection that is no longer the current one
    if (active !== connection) return;
    disarmStallWatchdog();
    cancelStallWatchdog = stallTimers.set(() => {
      cancelStallWatchdog = undefined;
      // skip: a late timer of a connection that was already replaced
      if (active !== connection) return;
      connection.stream?.close();
      scheduleReconnect();
    }, SSE_STALL_TIMEOUT_MS);
  };

  // `subscribers` is a flat Set across all entities; a transport that delivers every frame
  // would otherwise fire an `invoice` subscriber on each `user` frame.
  // Frames without an aggregateType (channel-in-app:event:delivered) are named after their
  // event type, so the frame name is the subscription key and the signal is synthesized.
  const handleEvent = (raw: string, frameName: string): void => {
    let parsed: LiveEvent["data"];
    try {
      const body: unknown = JSON.parse(raw);
      const aggregateType = propertyOf(body, "aggregateType");
      parsed =
        typeof aggregateType === "string"
          ? (body as LiveEvent["data"])
          : {
              aggregateType: frameName,
              eventType: frameName,
              createdAt: Temporal.Instant.fromEpochMilliseconds(now()).toString(),
            };
    } catch {
      // skip: malformed SSE payload, drop it rather than crash all subscribers
      return;
    }
    const event: LiveEvent = { type: parsed.aggregateType, data: parsed };
    for (const sub of subscribers) {
      if (sub.entityName === parsed.aggregateType) sub.listener(event);
    }
  };

  const emitResync = (): void => {
    const createdAt = Temporal.Instant.fromEpochMilliseconds(now()).toString();
    for (const sub of [...subscribers]) {
      sub.listener({
        type: sub.entityName,
        data: { aggregateType: sub.entityName, eventType: LIVE_RESYNC_EVENT_TYPE, createdAt },
      });
    }
  };

  const wireEntity = (connection: Connection, entityName: string): void => {
    // skip: already wired for this entity on this connection
    if (wiredEntities.has(entityName)) return;
    connection.stream?.expectFrame?.(entityName);
    wiredEntities.add(entityName);
  };

  const connect = (): void => {
    const connection: Connection = { stream: undefined };
    active = connection;
    wiredEntities.clear();
    let sessionEndedSignalled = false;
    const signalSessionEnded = (): void => {
      // skip: the frame and the closed signal can both report the same session end
      if (sessionEndedSignalled) return;
      sessionEndedSignalled = true;
      const { renewSession } = options;
      if (renewSession === undefined || renewedSinceOpen) {
        onSessionEnded?.();
        return;
      }
      renewedSinceOpen = true;
      void renewSession().then((outcome) => {
        // skip: closed or replaced while the renewal ran
        if (active !== connection) return;
        if (outcome === "ended") {
          onSessionEnded?.();
          return;
        }
        connection.stream?.close();
        if (outcome === "renewed") {
          active = undefined;
          connect();
          return;
        }
        // The token is still the refused one, so the reconnect after the network returns may renew again.
        renewedSinceOpen = false;
        scheduleReconnect();
      });
    };
    const handlers: LiveStreamHandlers = {
      // Armed on open, not before: a scale-from-zero cold start can hold the handshake longer
      // than the stall timeout, and aborting it would restart the cold start on every retry.
      onOpen: () => {
        // skip: an open of a connection that was already replaced or closed
        if (active !== connection) return;
        armStallWatchdog(connection);
        reconnectAttempt = 0;
        renewedSinceOpen = false;
        emitResync();
      },
      onFrame: (name, data) => {
        // skip: a frame of a connection that was already replaced or closed
        if (active !== connection) return;
        if (name === SESSION_ENDED_FRAME) {
          const code = sessionEndedFrameCode(data);
          if (code !== undefined && isSessionEndedError({ code, httpStatus: 401 })) {
            disarmStallWatchdog();
            signalSessionEnded();
            // skip: a reconnect after a session end would only be refused again
            return;
          }
          armStallWatchdog(connection);
          return;
        }
        armStallWatchdog(connection);
        if (name !== PING_FRAME) handleEvent(data, name);
      },
      onClosed: ({ sessionEnded }) => {
        // skip: closeIfEmpty or a newer connection took over meanwhile
        if (active !== connection) return;
        disarmStallWatchdog();
        // A transport that ends the stream after the frame reports it as an ordinary close.
        if (sessionEnded || sessionEndedSignalled) {
          signalSessionEnded();
          // skip: the session ended, reconnecting would only be refused again
          return;
        }
        scheduleReconnect();
      },
    };
    let stream: LiveStream | undefined;
    try {
      stream = transport(handlers);
    } catch (error) {
      // A throwing transport must not leave a dead connection that blocks every later subscribe.
      active = undefined;
      throw error;
    }
    if (stream === undefined) {
      active = undefined;
      return;
    }
    connection.stream = stream;
    for (const sub of subscribers) wireEntity(connection, sub.entityName);
  };

  const scheduleReconnect = (): void => {
    // skip: a reconnect is already pending
    if (cancelReconnect !== undefined) return;
    const delay = reconnectDelayMs(reconnectAttempt, random());
    reconnectAttempt += 1;
    const reconnectNow = (): void => {
      cancelReconnect?.();
      cancelReconnect = undefined;
      active = undefined;
      connect();
    };
    const cancelTimer = timers.set(reconnectNow, delay);
    const stopWaitingForOnline = networkOnline(reconnectNow);
    cancelReconnect = () => {
      cancelTimer();
      stopWaitingForOnline();
    };
  };

  const ensureConnected = (): void => {
    // skip: connected, or waiting for the backoff timer to reconnect
    if (active !== undefined || cancelReconnect !== undefined) return;
    connect();
  };

  const closeIfEmpty = (): void => {
    // skip: subscribers remain, connection still needed
    if (subscribers.size > 0) return;
    if (cancelReconnect !== undefined) {
      cancelReconnect();
      cancelReconnect = undefined;
    }
    reconnectAttempt = 0;
    // A fresh connection after the last subscriber left must be allowed its own renewal.
    renewedSinceOpen = false;
    disarmStallWatchdog();
    // skip: already closed, nothing to close
    if (active === undefined) return;
    const closing = active;
    active = undefined;
    closing.stream?.close();
    wiredEntities.clear();
  };

  return (entityName, listener) => {
    ensureConnected();
    if (active !== undefined) wireEntity(active, entityName);
    const sub: EntitySubscriber = { entityName, listener };
    subscribers.add(sub);
    return () => {
      subscribers.delete(sub);
      closeIfEmpty();
    };
  };
}
