import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { isSessionEndedError, type LiveEventSubscriber } from "../../index.ts";
import {
  createLiveEventChannel,
  type LiveEventTimers,
  type LiveStreamTransport,
  PING_FRAME,
  SESSION_ENDED_FRAME,
} from "../../live/live-event-channel.ts";

// EventSource binding of the live channel for the web renderer: creates an EventSource for
// /api/sse and wires one addEventListener per entity (the server names each frame after
// aggregateType; see sse-route.ts). Connection lifecycle lives in live/live-event-channel.ts.

export {
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  reconnectDelayMs,
  SSE_STALL_TIMEOUT_MS,
} from "../../live/live-event-channel.ts";
export type { LiveEventTimers };

export type CreateEventSourceLiveEventsOptions = {
  /** URL of the SSE endpoint. Defaults to /api/sse, where
   * createSseRoute mounts it on the Kumiko server. Override this when
   * the mount path differs. */
  readonly url?: string;
  /** Fires once per connection when the session ended: the server refused the SSE
   *  handshake, or opened the stream with a `session-ended` frame (stale auth
   *  cookie downgraded to anonymous). Same codes as the dispatcher path. */
  readonly onSessionEnded?: () => void;
  /** Reconnect-timer seam; defaults to the global setTimeout/clearTimeout. */
  readonly timers?: LiveEventTimers;
  /** Stall-watchdog timer seam; defaults to the global setTimeout/clearTimeout. */
  readonly stallTimers?: LiveEventTimers;
  /** Jitter source in [0, 1); defaults to Math.random. */
  readonly random?: () => number;
  /** Clock for synthetic resync events; defaults to Date.now. */
  readonly now?: () => number;
  /** Fires when the device reports it is back online; defaults to the window `online` event. */
  readonly networkOnline?: (listener: () => void) => () => void;
};

function subscribeWindowOnline(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => {};
  }
  // The cleanup can run after the global window is gone (teardown), so it keeps its own reference.
  const target = window;
  target.addEventListener("online", listener);
  return () => target.removeEventListener("online", listener);
}

function hasErrorCode(body: unknown): body is { readonly error: { readonly code: string } } {
  if (typeof body !== "object" || body === null || !("error" in body)) return false;
  const { error } = body;
  return (
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
  );
}

// EventSource never exposes the HTTP status, so one plain fetch of the same
// URL tells a session end apart from an outage. Aborted right after the
// headers/body so a 200 doesn't hold a second stream open.
async function isSessionEndedRejection(url: string): Promise<boolean> {
  const controller = new AbortController();
  try {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: { Accept: "text/event-stream" },
      signal: controller.signal,
    });
    if (res.status !== 401) return false;
    const body: unknown = await res.json();
    return hasErrorCode(body) && isSessionEndedError({ code: body.error.code, httpStatus: 401 });
  } catch {
    // skip: probe failed (offline, unparseable body) — not evidence of a session end
    return false;
  } finally {
    controller.abort();
  }
}

function frameData(event: unknown): string {
  const data = propertyOf(event, "data");
  return typeof data === "string" ? data : "";
}

function createEventSourceTransport(url: string, probeSessionEnd: boolean): LiveStreamTransport {
  return (handlers) => {
    // skip: no window/EventSource available (SSR/non-browser), nothing to connect
    if (typeof window === "undefined" || typeof EventSource === "undefined") return undefined;
    const connection = new EventSource(url);
    connection.addEventListener(PING_FRAME, () => handlers.onFrame(PING_FRAME, ""));
    connection.addEventListener("open", () => handlers.onOpen());
    connection.addEventListener(SESSION_ENDED_FRAME, (e) =>
      handlers.onFrame(SESSION_ENDED_FRAME, frameData(e)),
    );
    connection.addEventListener("error", () => {
      // skip: CONNECTING means a dropped stream the browser retries itself;
      // only a refused handshake (non-200) closes the EventSource for good.
      if (connection.readyState !== EventSource.CLOSED) return;
      void (probeSessionEnd ? isSessionEndedRejection(url) : Promise.resolve(false)).then(
        (sessionEnded) => handlers.onClosed({ sessionEnded }),
      );
    });
    return {
      close: () => connection.close(),
      expectFrame: (name) =>
        connection.addEventListener(name, (e) => handlers.onFrame(name, frameData(e))),
    };
  };
}

/** Returns an EventSource-backed `LiveEventSubscriber`.
 *  Typically called once during app bootstrap and passed as a value to
 *  `<LiveEventsProvider>`; `createKumikoApp` does this. */
export function createEventSourceLiveEvents(
  options: CreateEventSourceLiveEventsOptions = {},
): LiveEventSubscriber {
  return createLiveEventChannel({
    transport: createEventSourceTransport(
      options.url ?? "/api/sse",
      options.onSessionEnded !== undefined,
    ),
    ...(options.onSessionEnded !== undefined && { onSessionEnded: options.onSessionEnded }),
    ...(options.timers !== undefined && { timers: options.timers }),
    ...(options.stallTimers !== undefined && { stallTimers: options.stallTimers }),
    ...(options.random !== undefined && { random: options.random }),
    ...(options.now !== undefined && { now: options.now }),
    networkOnline: options.networkOnline ?? subscribeWindowOnline,
  });
}
