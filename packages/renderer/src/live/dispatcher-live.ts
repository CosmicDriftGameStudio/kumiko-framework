import { QUERY_BATCH_MAX_SIZE } from "@cosmicdrift/kumiko-types/query-batch";
import {
  type BatchResult,
  type Command,
  createStore,
  type Dispatcher,
  type DispatcherError,
  type DispatcherStatus,
  generateRequestId,
  type PendingFile,
  type PendingWrite,
  type QueryOpts,
  type QueryResult,
  type StreamOpts,
  type WriteOpts,
  type WriteResult,
} from "../headless/index.ts";
import { noteServerClock } from "../server-clock.ts";
import { activeTenantHeader } from "./active-tenant.ts";
import { CSRF_HEADER_NAME, readCsrfToken } from "./csrf.ts";
import {
  batchEnvelopeSchema,
  errorOnlyEnvelopeSchema,
  queryBatchEnvelopeSchema,
  queryBatchSlotStatusSchema,
  queryEnvelopeSchema,
  type ServerErrorLike,
  writeEnvelopeSchema,
} from "./envelopes.ts";
import { buildAbortError, buildNetworkError, mapServerError } from "./error-mapping.ts";
import { LOCALE_HEADER_NAME, readActiveLocale } from "./locale.ts";
import { iterateSseChunks } from "./sse-stream.ts";

// HTTP-only dispatcher. Maps Kumiko's client-side Dispatcher contract to
// `POST /api/{write,query,batch}`. No local store, no queue, no retry —
// a failed call surfaces immediately. This is the right fit for:
//   - web admin/cockpit apps (always-online context)
//   - mobile "managed" apps where offline means "locked"
//
// For local-first UIs (mobile-field apps, PWA offline mode) use
// @cosmicdrift/kumiko-dispatcher-savable — same contract, different semantics.
//
// Wiring — app entrypoint:
//   const dispatcher = createLiveDispatcher();  // defaults are fine for same-origin
//   <DispatcherProvider dispatcher={dispatcher}>...
//
// Split-deploy (API on a different origin):
//   const dispatcher = createLiveDispatcher({ baseUrl: "https://api.example.com" });
//   // Requires CORS + matching cookie SameSite=None; Secure.

// The dispatcher only ever calls fetch(url, init); a narrow type lets a wrapper (e.g. a bearer-token one) be passed.
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type LiveDispatcherOptions = {
  // Base URL for API calls. Default "" → relative paths (same-origin via
  // Vite-proxy in dev, reverse-proxy in prod). Set to a full origin only
  // for split-deploy with CORS.
  readonly baseUrl?: string;
  // Override fetch — used by tests to inject a spy/mock. Defaults to
  // globalThis.fetch; in environments without it (very old Node,
  // non-browser runtimes missing a polyfill) the dispatcher throws at
  // first call instead of construction (no reason to fail boot in an
  // SSR pre-pass where fetch may be wired in later).
  readonly fetch?: FetchLike;
  // Source of the CSRF token. Defaults to `document.cookie`. Tests
  // inject a string; React-Native apps could inject a token fetched
  // from a /session endpoint when they don't have same-origin cookies.
  readonly readCsrf?: () => string | undefined;
};

// Paths — matched against the server routes (packages/framework/src/api/routes.ts).
// Kept as constants so refactors elsewhere (api-constants.ts bumped on the
// server) flag a mismatch here in a code review instead of at runtime.
const PATH_WRITE = "/api/write";
const PATH_QUERY = "/api/query";
const PATH_QUERY_BATCH = "/api/query-batch";
const PATH_BATCH = "/api/batch";
const PATH_STREAM = "/api/stream";

export function createLiveDispatcher(options: LiveDispatcherOptions = {}): Dispatcher {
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

  type CallResult =
    | { readonly ok: true; readonly body: unknown; readonly status: number }
    | {
        readonly ok: false;
        readonly networkFailure: DispatcherError;
        // Set when the server answered but the body was not JSON.
        readonly status?: number;
      };

  async function callJson(
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<CallResult> {
    const f = options.fetch ?? globalThis.fetch;
    if (!f) {
      return {
        ok: false,
        networkFailure: buildNetworkError(
          "fetch is not available in this runtime — inject via LiveDispatcherOptions.fetch",
        ),
      };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    const csrf = readCsrf();
    if (csrf !== undefined) headers[CSRF_HEADER_NAME] = csrf;
    const locale = readActiveLocale();
    if (locale !== undefined) headers[LOCALE_HEADER_NAME] = locale;
    Object.assign(headers, activeTenantHeader(csrf));
    // If no CSRF token, still send the request — public / pre-login
    // routes like /auth/login don't require CSRF, and POST /write/query/
    // batch against a logged-out client returns 401 via auth-middleware
    // which is a cleaner error than a csrf-mismatch.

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
      if (isAbortError(e)) {
        return { ok: false, networkFailure: buildAbortError() };
      }
      observeNetworkOutcome(false);
      return { ok: false, networkFailure: buildNetworkError(e) };
    }

    observeNetworkOutcome(true);
    noteServerClock(response.headers);

    // JSON body parse. A server that returned a non-JSON body for any
    // reason (HTML error page from a reverse-proxy, empty body on a
    // weird 502) maps to network-error — structurally the same as a
    // fetch-throw from the UI's perspective.
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (e) {
      return {
        ok: false,
        networkFailure: buildNetworkError(
          `invalid JSON response (${response.status}): ${
            e instanceof Error ? e.message : String(e)
          }`,
        ),
        status: response.status,
      };
    }
    return { ok: true, body: parsed, status: response.status };
  }

  async function query<TData = unknown>(
    type: string,
    payload: unknown,
    opts?: QueryOpts,
  ): Promise<QueryResult<TData>> {
    const call = await callJson(PATH_QUERY, { type, payload }, opts?.signal);
    return normalizeQueryResponse<TData>(call);
  }

  // An older server has no batch route; native apps can be newer than the server they talk to.
  let batchRouteMissing = false;

  async function queryBatchChunk(
    queries: readonly Command[],
    opts: QueryOpts | undefined,
  ): Promise<readonly QueryResult[]> {
    const asSingleQueries = (): Promise<readonly QueryResult[]> =>
      Promise.all(queries.map((q) => query(q.type, q.payload, opts)));
    if (batchRouteMissing) return asSingleQueries();
    const call = await callJson(PATH_QUERY_BATCH, { queries }, opts?.signal);
    if (!call.ok) {
      if (call.status !== ROUTE_NOT_FOUND_STATUS) {
        return queries.map(() => ({ isSuccess: false, error: call.networkFailure }));
      }
      batchRouteMissing = true;
      return asSingleQueries();
    }
    const envelope = queryBatchEnvelopeSchema.safeParse(call.body);
    if (!envelope.success || envelope.data.results.length !== queries.length) {
      if (call.status === ROUTE_NOT_FOUND_STATUS) {
        batchRouteMissing = true;
        return asSingleQueries();
      }
      const error = gateOrShapeError(call.body, call.status);
      return queries.map(() => ({ isSuccess: false, error }));
    }
    return envelope.data.results.map((slot) => {
      const slotStatus = queryBatchSlotStatusSchema.safeParse(slot);
      return normalizeQueryBody(
        slot,
        (slotStatus.success ? slotStatus.data.httpStatus : undefined) ??
          SLOT_WITHOUT_STATUS_FAILURE,
      );
    });
  }

  async function queryBatch(
    queries: readonly Command[],
    opts?: QueryOpts,
  ): Promise<readonly QueryResult[]> {
    const chunks: Command[][] = [];
    for (let i = 0; i < queries.length; i += QUERY_BATCH_MAX_SIZE) {
      chunks.push(queries.slice(i, i + QUERY_BATCH_MAX_SIZE));
    }
    const answers = await Promise.all(chunks.map((chunk) => queryBatchChunk(chunk, opts)));
    return answers.flat();
  }

  return {
    async write<TData = unknown>(
      type: string,
      payload: unknown,
      opts?: WriteOpts,
    ): Promise<WriteResult<TData>> {
      const body: Record<string, unknown> = { type, payload };
      // Idempotency by default: without a requestId the server-side
      // dedup never engages and a transport-level double-send duplicates
      // events. Callers with a logical-submit id (savable queue, form
      // controllers) pass their own and keep it across their retries.
      body["requestId"] = opts?.requestId ?? generateRequestId();
      const call = await callJson(PATH_WRITE, body, opts?.signal);
      return normalizeWriteResult<TData>(call);
    },

    query,

    queryBatch,

    async batch(commands: readonly Command[], opts?: WriteOpts): Promise<BatchResult> {
      const body: Record<string, unknown> = { commands };
      // One id for the whole batch — the server caches the BatchResult
      // under it, so a retried batch returns the cached outcome instead of
      // re-executing the commands.
      body["requestId"] = opts?.requestId ?? generateRequestId();
      const call = await callJson(PATH_BATCH, body, opts?.signal);
      return normalizeBatchResponse(call);
    },

    async *stream<TChunk = unknown>(
      type: string,
      payload: unknown,
      opts?: StreamOpts,
    ): AsyncGenerator<TChunk, void, undefined> {
      const f = options.fetch ?? globalThis.fetch;
      if (!f) {
        throw buildNetworkError(
          "fetch is not available in this runtime — inject via LiveDispatcherOptions.fetch",
        );
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      const csrf = readCsrf();
      if (csrf !== undefined) headers[CSRF_HEADER_NAME] = csrf;
      const locale = readActiveLocale();
      if (locale !== undefined) headers[LOCALE_HEADER_NAME] = locale;
      Object.assign(headers, activeTenantHeader(csrf));

      let response: Response;
      try {
        response = await f(`${baseUrl}${PATH_STREAM}`, {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({ type, payload }),
          signal: opts?.signal,
        });
      } catch (e) {
        if (isAbortError(e)) throw buildAbortError();
        observeNetworkOutcome(false);
        throw buildNetworkError(e);
      }

      observeNetworkOutcome(true);

      const contentType = response.headers.get("content-type") ?? "";
      // Pre-SSE gate failures (PAT deny, etc.) return a normal JSON error
      // envelope — map them like /api/query before trying to read SSE.
      if (!contentType.includes("text/event-stream")) {
        let parsed: unknown;
        try {
          parsed = await response.json();
        } catch (e) {
          throw buildNetworkError(
            `invalid stream response (${response.status}): ${
              e instanceof Error ? e.message : String(e)
            }`,
          );
        }
        const gateFailure = errorOnlyEnvelopeSchema.safeParse(parsed);
        if (gateFailure.success) {
          throw mapServerErrorWithStatus(gateFailure.data.error, response.status);
        }
        throw buildNetworkError(`unexpected non-SSE stream response (${response.status})`);
      }

      if (!response.body) {
        throw buildNetworkError("stream response has no body");
      }

      try {
        yield* iterateSseChunks<TChunk>(response.body);
      } catch (e) {
        // Abort can surface on the initial fetch OR while reading the SSE
        // body — both must map to the same `aborted` envelope so hooks
        // (useStreamHandler) can ignore user-cancel without an error toast.
        if (isAbortError(e) || opts?.signal?.aborted) throw buildAbortError();
        observeNetworkOutcome(false);
        throw e;
      }
    },

    statusStore,
    // Live dispatcher has no queue. Returning a constant empty array
    // keeps the contract uniform with savable; UI code that renders
    // pending-badges draws nothing instead of branching on dispatcher
    // type.
    pendingWrites: (): readonly PendingWrite[] => EMPTY_PENDING_WRITES,
    pendingFiles: (): readonly PendingFile[] => EMPTY_PENDING_FILES,
  };
}

const EMPTY_PENDING_WRITES: readonly PendingWrite[] = Object.freeze([]);
const EMPTY_PENDING_FILES: readonly PendingFile[] = Object.freeze([]);

type CallOutcome =
  | { readonly ok: true; readonly body: unknown; readonly status: number }
  | { readonly ok: false; readonly networkFailure: DispatcherError; readonly status?: number };

const ROUTE_NOT_FOUND_STATUS = 404;
// The batch response itself is 200, so a failed slot without its own status must not inherit it: 200 would hide the failure from every status check.
const SLOT_WITHOUT_STATUS_FAILURE = 500;

function buildUnexpectedShapeError(status: number): DispatcherError {
  // The server did answer: keep its status so 401/5xx handling still applies.
  return { ...buildNetworkError(`unexpected response shape (${status})`), httpStatus: status };
}

// Middleware gates (csrf, origin, auth, rate limits) answer write and batch
// calls with a bare `{ error }`, without the isSuccess envelope.
function gateOrShapeError(body: unknown, status: number): DispatcherError {
  const gateFailure = errorOnlyEnvelopeSchema.safeParse(body);
  return gateFailure.success
    ? mapServerErrorWithStatus(gateFailure.data.error, status)
    : buildUnexpectedShapeError(status);
}

// Write / Batch share the same envelope: `{ isSuccess: true, data }` on
// success, `{ isSuccess: false, error: ServerErrorInfo, ... }` on failure.
// Query uses a different envelope (see normalizeQueryResponse).
function normalizeWriteResult<TData>(call: CallOutcome): WriteResult<TData> {
  if (!call.ok) return { isSuccess: false, error: call.networkFailure };
  const envelope = writeEnvelopeSchema.safeParse(call.body);
  if (!envelope.success) {
    return { isSuccess: false, error: gateOrShapeError(call.body, call.status) };
  }
  const body = envelope.data;
  if (body.isSuccess) return { isSuccess: true, data: body.data as TData };
  return { isSuccess: false, error: mapServerErrorWithStatus(body.error, call.status) };
}

function normalizeBatchResponse(call: CallOutcome): BatchResult {
  if (!call.ok) {
    return { isSuccess: false, error: call.networkFailure, failedIndex: -1, results: [] };
  }
  const envelope = batchEnvelopeSchema.safeParse(call.body);
  if (!envelope.success) {
    return {
      isSuccess: false,
      error: gateOrShapeError(call.body, call.status),
      failedIndex: -1,
      results: [],
    };
  }
  const body = envelope.data;
  const results = body.results.map((item): WriteResult => {
    if (item.isSuccess) return { isSuccess: true, data: item.data };
    return { isSuccess: false, error: mapServerErrorWithStatus(item.error, call.status) };
  });
  if (body.isSuccess) return { isSuccess: true, results };
  return {
    isSuccess: false,
    error: mapServerErrorWithStatus(body.error, call.status),
    failedIndex: body.failedIndex,
    results,
  };
}

// Query envelope: Kumiko's /api/query returns `{ data: ... }` on success
// (no isSuccess flag) and `{ error: { code, i18nKey, message, ... } }`
// on failure. Source of truth: packages/framework/src/api/routes.ts:85
// (the query route handler that emits `c.json({ data: result })`).
function normalizeQueryResponse<TData>(call: CallOutcome): QueryResult<TData> {
  if (!call.ok) return { isSuccess: false, error: call.networkFailure };
  return normalizeQueryBody<TData>(call.body, call.status);
}

// One /api/query body, also the shape of each slot of /api/query-batch.
function normalizeQueryBody<TData>(rawBody: unknown, status: number): QueryResult<TData> {
  const envelope = queryEnvelopeSchema.safeParse(rawBody);
  if (!envelope.success) {
    return { isSuccess: false, error: buildUnexpectedShapeError(status) };
  }
  const body = envelope.data;
  if (body.error) {
    return { isSuccess: false, error: mapServerErrorWithStatus(body.error, status) };
  }
  return { isSuccess: true, data: body.data as TData };
}

// The HTTP status carries the failure-status; the error body itself
// doesn't repeat it (serializeError drops httpStatus to keep the wire
// payload lean). Every envelope has to reinject it from Response.status,
// otherwise status-based checks like isSessionEndedError never match.
function mapServerErrorWithStatus(error: ServerErrorLike, responseStatus: number): DispatcherError {
  return mapServerError({ ...error, httpStatus: error.httpStatus ?? responseStatus });
}

function isAbortError(e: unknown): boolean {
  return !!e && typeof e === "object" && "name" in e && e.name === "AbortError";
}
