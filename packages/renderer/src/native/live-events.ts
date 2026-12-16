import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { AppState } from "react-native";
import {
  createLiveEventChannel,
  type LiveEventTimers,
  type LiveSessionRenewal,
  type LiveStreamTransport,
} from "../live/live-event-channel.ts";
import { parseSseBlock } from "../live/sse-stream.ts";
import { isSessionEndedError } from "../session/session-ended.tsx";
import type { LiveEventSubscriber } from "../sse/live-events.tsx";

// React Native has no EventSource and no readable fetch stream, but XMLHttpRequest exposes
// `responseText` while the response is still arriving.

// ponytail: responseText grows for the lifetime of the stream, so past this size the stream is
// rebuilt; the resync on the next open covers the frames lost in between.
export const NATIVE_STREAM_MAX_RESPONSE_CHARS = 512 * 1024;

const XHR_HEADERS_RECEIVED = 2;
const XHR_DONE = 4;
const FRAME_SEPARATOR = "\n\n";

export type NativeXhr = {
  open: (method: string, url: string) => void;
  setRequestHeader: (name: string, value: string) => void;
  withCredentials: boolean;
  readonly readyState: number;
  readonly status: number;
  readonly responseText: string;
  addEventListener: (
    type: "readystatechange" | "progress" | "error" | "abort" | "timeout",
    listener: () => void,
  ) => void;
  send: () => void;
  abort: () => void;
};

export type CreateNativeLiveEventsOptions = {
  readonly serverUrl: string;
  readonly getToken: () => string | undefined;
  readonly onSessionEnded?: () => void;
  /** Renews a refused token once before the session counts as ended; the stream then reconnects with the new token. */
  readonly renewSession?: () => Promise<LiveSessionRenewal>;
  /** XHR factory seam; defaults to the global XMLHttpRequest. */
  readonly createXhr?: () => NativeXhr;
  readonly maxResponseChars?: number;
  readonly timers?: LiveEventTimers;
  readonly stallTimers?: LiveEventTimers;
  readonly random?: () => number;
  readonly now?: () => number;
  /** Fires when the app is back in the foreground; defaults to the AppState `active` change. */
  readonly networkOnline?: (listener: () => void) => () => void;
};

function subscribeAppForeground(listener: () => void): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") listener();
  });
  return () => subscription.remove();
}

function isSessionEndedBody(responseText: string): boolean {
  try {
    const code = propertyOf(propertyOf(JSON.parse(responseText), "error"), "code");
    return typeof code === "string" && isSessionEndedError({ code, httpStatus: 401 });
  } catch {
    // skip: unparseable body, not evidence of a session end
    return false;
  }
}

function createXhrTransport(options: {
  readonly url: string;
  readonly getToken: () => string | undefined;
  readonly createXhr: () => NativeXhr;
  readonly maxResponseChars: number;
}): LiveStreamTransport {
  return (handlers) => {
    const xhr = options.createXhr();
    let processedChars = 0;
    let opened = false;
    let finished = false;

    const finish = (sessionEnded: boolean): void => {
      // skip: already reported or closed by the channel
      if (finished) return;
      finished = true;
      handlers.onClosed({ sessionEnded });
    };

    // Only complete blocks are parsed; the tail waits for its blank line.
    const drainFrames = (): void => {
      const text = xhr.responseText;
      const blockEnd = text.lastIndexOf(FRAME_SEPARATOR);
      if (blockEnd < processedChars) return;
      const complete = text.slice(processedChars, blockEnd);
      processedChars = blockEnd + FRAME_SEPARATOR.length;
      for (const block of complete.split(FRAME_SEPARATOR)) {
        const frame = parseSseBlock(block);
        if (frame !== null && !finished) handlers.onFrame(frame.event, frame.data);
      }
    };

    const onChange = (): void => {
      // skip: closed by the channel or already reported
      if (finished) return;
      if (xhr.readyState === XHR_DONE) {
        if (xhr.status === 200) {
          drainFrames();
          finish(false);
        } else {
          finish(xhr.status === 401 && isSessionEndedBody(xhr.responseText));
        }
        return;
      }
      // skip: headers of a refused handshake, the body decides at DONE
      if (xhr.readyState < XHR_HEADERS_RECEIVED || xhr.status !== 200) return;
      if (!opened) {
        opened = true;
        handlers.onOpen();
      }
      drainFrames();
      if (!finished && xhr.responseText.length > options.maxResponseChars) {
        xhr.abort();
        finish(false);
      }
    };

    xhr.open("GET", options.url);
    xhr.setRequestHeader("Accept", "text/event-stream");
    const token = options.getToken();
    if (token !== undefined) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.withCredentials = false;
    xhr.addEventListener("readystatechange", onChange);
    xhr.addEventListener("progress", onChange);
    xhr.addEventListener("error", () => finish(false));
    xhr.addEventListener("abort", () => finish(false));
    xhr.addEventListener("timeout", () => finish(false));
    xhr.send();

    return {
      close: () => {
        finished = true;
        xhr.abort();
      },
    };
  };
}

export function createNativeLiveEvents(
  options: CreateNativeLiveEventsOptions,
): LiveEventSubscriber {
  return createLiveEventChannel({
    transport: createXhrTransport({
      url: `${options.serverUrl}/api/sse`,
      getToken: options.getToken,
      createXhr: options.createXhr ?? (() => new XMLHttpRequest()),
      maxResponseChars: options.maxResponseChars ?? NATIVE_STREAM_MAX_RESPONSE_CHARS,
    }),
    ...(options.onSessionEnded !== undefined && { onSessionEnded: options.onSessionEnded }),
    ...(options.renewSession !== undefined && { renewSession: options.renewSession }),
    ...(options.timers !== undefined && { timers: options.timers }),
    ...(options.stallTimers !== undefined && { stallTimers: options.stallTimers }),
    ...(options.random !== undefined && { random: options.random }),
    ...(options.now !== undefined && { now: options.now }),
    networkOnline: options.networkOnline ?? subscribeAppForeground,
  });
}
