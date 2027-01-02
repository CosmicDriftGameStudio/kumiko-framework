import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  createStore,
  type DispatcherError,
  type DispatcherStatus,
  type StreamOpts,
} from "../headless/index.ts";
import { noteServerClock } from "../server-clock.ts";
import { activeTenantHeader } from "./active-tenant.ts";
import { CSRF_HEADER_NAME, readCsrfToken } from "./csrf.ts";
import type { LiveDispatcherOptions } from "./dispatcher-live.ts";
import { errorOnlyEnvelopeSchema } from "./envelopes.ts";
import { buildAbortError, buildNetworkError } from "./error-mapping.ts";
import { type CallOutcome, mapServerErrorWithStatus } from "./live-responses.ts";
import { LOCALE_HEADER_NAME, readActiveLocale } from "./locale.ts";
import { iterateSseChunks } from "./sse-stream.ts";

// Matched against the server routes, like the paths in dispatcher-live.ts.
const PATH_STREAM = "/api/stream";

type PostResult =
  | { readonly ok: true; readonly response: Response }
  | { readonly ok: false; readonly networkFailure: DispatcherError };

export function createLiveTransport(options: LiveDispatcherOptions) {
  const baseUrl = options.baseUrl ?? "";
  const readCsrf = options.readCsrf ?? (() => readCsrfToken());

  // Status state — transitions between "online" and "offline" driven
  // purely by call outcomes. "syncing" never fires here (live has
  // nothing to catch up on). Initial "online": optimism — we haven't
  // proven the server is unreachable, and a down-state on boot would
  // show an offline-toast before the user has even clicked anything.
  const statusStore = createStore<DispatcherStatus>("online");

  // A status-flip drives network-error → "offline" and any subsequent
  // success → "online". Typed server failures (400, 403, ...) don't flip
  // status — the network reached the server, the server answered, we're
  // online in every operational sense.
  function observeNetworkOutcome(ok: boolean): void {
    statusStore.setState(ok ? "online" : "offline");
  }

  // If no CSRF token, still send the request — public / pre-login
  // routes like /auth/login don't require CSRF, and POST /write/query/
  // batch against a logged-out client returns 401 via auth-middleware
  // which is a cleaner error than a csrf-mismatch.
  function requestHeaders(accept: string): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: accept };
    const csrf = readCsrf();
    if (csrf !== undefined) headers[CSRF_HEADER_NAME] = csrf;
    const locale = readActiveLocale();
    if (locale !== undefined) headers[LOCALE_HEADER_NAME] = locale;
    return Object.assign(headers, activeTenantHeader(csrf));
  }

  async function post(
    path: string,
    accept: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<PostResult> {
    const f = options.fetch ?? globalThis.fetch;
    if (!f) {
      const networkFailure = buildNetworkError(
        "fetch is not available in this runtime — inject via LiveDispatcherOptions.fetch",
      );
      return { ok: false, networkFailure };
    }
    const headers = requestHeaders(accept);
    let response: Response;
    try {
      response = await f(`${baseUrl}${path}`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      // Abort surfaces as a DOMException with name="AbortError" in the
      // standard fetch contract. Handle it distinctly so the caller
      // doesn't see the user-cancellation as a network drop.
      if (isAbortError(e)) return { ok: false, networkFailure: buildAbortError() };
      observeNetworkOutcome(false);
      return { ok: false, networkFailure: buildNetworkError(e) };
    }
    observeNetworkOutcome(true);
    return { ok: true, response };
  }

  async function callJson(
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<CallOutcome> {
    const posted = await post(path, "application/json", body, signal);
    if (!posted.ok) return posted;
    const { response } = posted;
    noteServerClock(response.headers);
    // A server that returned a non-JSON body for any reason (HTML error
    // page from a reverse-proxy, empty body on a weird 502) maps to
    // network-error — structurally the same as a fetch-throw from the
    // UI's perspective.
    try {
      return { ok: true, body: await response.json(), status: response.status };
    } catch (e) {
      const networkFailure = buildNetworkError(
        `invalid JSON response (${response.status}): ${errorMessageOf(e)}`,
      );
      return { ok: false, networkFailure, status: response.status };
    }
  }

  // Pre-SSE gate failures (PAT deny, etc.) return a normal JSON error
  // envelope — map them like /api/query.
  async function preStreamFailure(response: Response): Promise<DispatcherError> {
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (e) {
      return buildNetworkError(
        `invalid stream response (${response.status}): ${errorMessageOf(e)}`,
      );
    }
    const gateFailure = errorOnlyEnvelopeSchema.safeParse(parsed);
    return gateFailure.success
      ? mapServerErrorWithStatus(gateFailure.data.error, response.status)
      : buildNetworkError(`unexpected non-SSE stream response (${response.status})`);
  }

  async function* stream<TChunk = unknown>(
    type: string,
    payload: unknown,
    opts?: StreamOpts,
  ): AsyncGenerator<TChunk, void, undefined> {
    const posted = await post(PATH_STREAM, "text/event-stream", { type, payload }, opts?.signal);
    if (!posted.ok) throw posted.networkFailure;
    const { response } = posted;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream")) throw await preStreamFailure(response);
    if (!response.body) throw buildNetworkError("stream response has no body");

    try {
      yield* iterateSseChunks<TChunk>(response.body);
    } catch (e) {
      // Abort can surface on the initial fetch OR while reading the SSE
      // body — both must map to the same `aborted` envelope so hooks
      // (useStreamHandler) can ignore user-cancel without an error toast.
      if (isAbortError(e) || opts?.signal?.aborted) throw buildAbortError();
      // A DispatcherError (plain object) came from the answer itself, e.g. an error frame: the
      // server was reached. Only a failed read throws a real Error.
      if (e instanceof Error) observeNetworkOutcome(false);
      throw e;
    }
  }

  return { statusStore, callJson, stream };
}

function isAbortError(e: unknown): boolean {
  return !!e && typeof e === "object" && "name" in e && e.name === "AbortError";
}
