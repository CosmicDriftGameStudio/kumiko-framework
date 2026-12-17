import type { FetchLike } from "../live/index.ts";
import { scheduleWithTimeout } from "./schedule-with-timeout.ts";

export const QUERY_TIMEOUT_MS = 20_000;

// Only pure reads may be cut off: a write, an upload or `/api/batch` that ran on the server must not look
// failed, and the live stream stays open by design.
const QUERY_PATH = /\/api\/(?:query|query-batch)(?:[?#]|$)/;

// The Response constructor rejects any body, even "", for these statuses.
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

function abortError(): Error {
  // React Native has no DOMException; the live dispatcher only checks the name.
  return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

// A body stream that ignores the signal (a proxy that sends headers and then stalls) still ends with the timer.
function textUntilAbort(response: Response, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort);
    response
      .text()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** Ends a query the server does not answer within `ms` as a network error, so the page shows its retry. */
export function withQueryTimeout(
  send: FetchLike,
  options: {
    readonly ms?: number;
    readonly wait?: (run: () => void, ms: number) => () => void;
  } = {},
): FetchLike {
  const ms = options.ms ?? QUERY_TIMEOUT_MS;
  const wait = options.wait ?? scheduleWithTimeout;
  return async (input, init) => {
    if (!QUERY_PATH.test(input)) return send(input, init);
    const controller = new AbortController();
    const callerSignal = init?.signal ?? undefined;
    const forwardAbort = (): void => controller.abort(callerSignal?.reason);
    if (callerSignal?.aborted === true) forwardAbort();
    callerSignal?.addEventListener("abort", forwardAbort);
    let timedOut = false;
    const cancel = wait(() => {
      timedOut = true;
      controller.abort();
    }, ms);
    try {
      const response = await send(input, { ...init, signal: controller.signal });
      // Read the body while the timer runs: the caller parses it after this returns, unguarded.
      const body = await textUntilAbort(response, controller.signal);
      return new Response(NULL_BODY_STATUSES.has(response.status) ? null : body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } catch (error) {
      // A TypeError is what fetch throws when the network fails; an AbortError would read as the user's cancel.
      if (timedOut) throw new TypeError(`Query timed out after ${ms} ms`);
      throw error;
    } finally {
      cancel();
      callerSignal?.removeEventListener("abort", forwardAbort);
    }
  };
}
