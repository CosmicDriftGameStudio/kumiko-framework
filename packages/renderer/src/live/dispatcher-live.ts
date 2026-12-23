import { QUERY_BATCH_MAX_SIZE } from "@cosmicdrift/kumiko-types/query-batch";
import {
  type BatchResult,
  type Command,
  type Dispatcher,
  generateRequestId,
  type PendingFile,
  type PendingWrite,
  type QueryOpts,
  type QueryResult,
  type WriteOpts,
  type WriteResult,
} from "../headless/index.ts";
import {
  queryBatchEnvelopeSchema,
  queryBatchSlotStatusSchema,
  queryEnvelopeSchema,
  writeEnvelopeSchema,
} from "./envelopes.ts";
import {
  buildUnexpectedShapeError,
  type CallOutcome,
  gateOrShapeError,
  mapServerErrorWithStatus,
  normalizeBatchResponse,
} from "./live-responses.ts";
import { createLiveTransport } from "./live-transport.ts";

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

const ROUTE_NOT_FOUND_STATUS = 404;
// The batch response itself is 200, so a failed slot without its own status must not inherit it: 200 would hide the failure from every status check.
const SLOT_WITHOUT_STATUS_FAILURE = 500;

export function createLiveDispatcher(options: LiveDispatcherOptions = {}): Dispatcher {
  const { statusStore, callJson, stream } = createLiveTransport(options);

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
    const envelope = call.ok ? queryBatchEnvelopeSchema.safeParse(call.body) : undefined;
    if (envelope?.success && envelope.data.results.length === queries.length) {
      return envelope.data.results.map(normalizeQuerySlot);
    }
    if (call.status === ROUTE_NOT_FOUND_STATUS) {
      batchRouteMissing = true;
      return asSingleQueries();
    }
    const error = call.ok ? gateOrShapeError(call.body, call.status) : call.networkFailure;
    return queries.map(() => ({ isSuccess: false, error }));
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

    stream,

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

// Query envelope: Kumiko's /api/query returns `{ data: ... }` on success
// (no isSuccess flag) and `{ error: { code, i18nKey, message, ... } }`
// on failure. Source of truth: packages/framework/src/api/routes.ts:85
// (the query route handler that emits `c.json({ data: result })`).
function normalizeQueryResponse<TData>(call: CallOutcome): QueryResult<TData> {
  if (!call.ok) return { isSuccess: false, error: call.networkFailure };
  return normalizeQueryBody<TData>(call.body, call.status);
}

function normalizeQuerySlot(slot: unknown): QueryResult {
  const slotStatus = queryBatchSlotStatusSchema.safeParse(slot);
  return normalizeQueryBody(
    slot,
    (slotStatus.success ? slotStatus.data.httpStatus : undefined) ?? SLOT_WITHOUT_STATUS_FAILURE,
  );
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
