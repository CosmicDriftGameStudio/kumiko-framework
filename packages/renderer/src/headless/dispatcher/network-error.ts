import type { DispatcherError } from "./types.ts";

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
  };
}
