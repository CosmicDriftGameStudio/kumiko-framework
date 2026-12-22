import type { DispatcherError } from "./types.ts";

// Structural, because the query timeout's error class lives in the native layer.
function isTimeout(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  if ("timedOut" in cause && cause.timedOut === true) return true;
  return "name" in cause && cause.name === "TimeoutError";
}

// Builds a DispatcherError for a failure that never reached the server —
// network dropped, DNS error, CORS block, fetch() threw. The UI should
// surface this differently (offline indicator, retry button) from a
// typed server-rejection; callers key off `code === "network_error"`.
export function buildNetworkError(cause: unknown): DispatcherError {
  const message = cause instanceof Error ? cause.message : String(cause ?? "network error");
  return {
    code: "network_error",
    // 0 is the JS fetch-failure convention (xhr.status is 0 on abort/fail
    // too). Distinguishes network from typed 5xx server errors.
    httpStatus: 0,
    i18nKey: "dispatcher.errors.network",
    message,
    // The outbox treats a request that ran out of time differently from one that never left the device.
    ...(isTimeout(cause) && { details: { timedOut: true } }),
  };
}
