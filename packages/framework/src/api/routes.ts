import { QUERY_BATCH_MAX_SIZE } from "@cosmicdrift/kumiko-types/query-batch";
import type { Clock } from "@cosmicdrift/kumiko-types/tz-context";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { hasAccess } from "../engine/access.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { SessionUser } from "../engine/types/handlers.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { Registry } from "../engine/types/index.ts";
import {
  AccessDeniedError,
  type KumikoError,
  NotFoundError,
  reraiseAsKumikoError,
  UnprocessableError,
  ValidationError,
} from "../errors/index.ts";
import { serializeError } from "../errors/serialize.ts";
import { toClientWriteErrorInfo } from "../errors/write-error-info.ts";

import type { BatchResult, Dispatcher } from "../pipeline/dispatcher.ts";
import { wrapToKumiko } from "../pipeline/dispatcher-utils.ts";
import { isPlainObject } from "../utils/is-plain-object.ts";
import { mapWithConcurrency } from "../utils/map-with-concurrency.ts";
import { stringifyJson } from "../utils/safe-json.ts";
import { APP_NOW_HEADER_NAME, Routes } from "./api-constants.ts";
import { getAuthTokenExpiry, getUser, type MiddlewareRejectCode } from "./auth-middleware.ts";
import { toContentfulStatus } from "./contentful-status.ts";
import { patAllows } from "./pat-scope.ts";
import { requestContext } from "./request-context.ts";
import {
  clientAbortResponse,
  closedRequestResponse,
  isClientAbort,
  logServerFault,
  queryErrorResponse,
  setRetryAfterHeader,
  writeErrorResponse,
} from "./route-error-responses.ts";
import { SSE_HEARTBEAT_INTERVAL_MS } from "./sse-route.ts";

// SSE frame event names for POST /api/stream. Parallel definition lives in
// @cosmicdrift/kumiko-renderer/headless (the live dispatcher imports that one) — framework
// cannot depend on the renderer for four string literals.
export const StreamFrame = {
  chunk: "chunk",
  ping: "ping",
  done: "done",
  error: "error",
} as const;

// Keeps one batch request from taking more than a few DB connections of the pool at once.
const QUERY_BATCH_CONCURRENCY = 4;

export type ApiRoutesOptions = {
  // Override the SSE heartbeat interval (ms). Default SSE_HEARTBEAT_INTERVAL_MS.
  // Deployment-tunable for proxies with different idle timeouts — also used
  // by tests with a short value to exercise the pre-pull race + ping path.
  readonly sseHeartbeatMs?: number;
  // The app clock stamped on every query answer; absent means the system clock.
  readonly clock?: Clock;
};

export function createApiRoutes(
  dispatcher: Dispatcher,
  registry: Registry,
  options: ApiRoutesOptions = {},
) {
  const heartbeatMs = options.sseHeartbeatMs ?? SSE_HEARTBEAT_INTERVAL_MS;
  const api = new Hono();

  // Stamped after the handler ran, so the client's skew estimate is not behind by the handler's
  // runtime. Whole milliseconds in ISO form: Temporal's toString() can run to nanoseconds, which
  // Date.parse on Hermes/JSC does not define.
  api.use("*", async (c, next) => {
    await next();
    const nowMs = options.clock?.now().epochMilliseconds ?? Date.now();
    c.header(APP_NOW_HEADER_NAME, new Date(nowMs).toISOString());
  });

  api.post(Routes.write, (c) => handleWrite(c, dispatcher, registry));
  api.post(Routes.batch, (c) => handleBatch(c, dispatcher, registry));
  api.post(Routes.query, (c) => handleQuery(c, dispatcher, registry));
  api.post(Routes.queryBatch, (c) => handleQueryBatch(c, dispatcher, registry));
  api.post(Routes.command, (c) => handleCommand(c, dispatcher, registry));
  api.post(Routes.stream, (c) => handleStream(c, dispatcher, heartbeatMs));

  return api;
}

async function handleWrite(c: Context, dispatcher: Dispatcher, registry: Registry) {
  const user = getUser(c);
  const body = await readDispatchBody(c);

  try {
    assertPayloadDepthAllowed(body.payload);
    assertPatAllowed(user, body.type);
    assertWriteEntryAllowed(registry, user, body.type);
    const result = await dispatcher.write(body.type, body.payload, user, body.requestId);
    if (!result.isSuccess) {
      return writeErrorResponse(c, reraiseAsKumikoError(result.error), body.type);
    }
    return jsonResponse(c, result);
  } catch (e) {
    return writeErrorResponse(c, toKumiko(e), body.type);
  }
}

async function handleBatch(c: Context, dispatcher: Dispatcher, registry: Registry) {
  const user = getUser(c);
  const body = await readJsonObject(c);
  const requestId = parseRequestId(body["requestId"]);
  const rawCommands = body["commands"];

  if (!Array.isArray(rawCommands)) {
    // Same validation_error contract a Zod schema on /batch would give; client SDKs key off it.
    return writeErrorResponse(c, invalidBodyError("commands", "array", typeof rawCommands));
  }

  const commands = rawCommands.map((raw, index) => parseDispatchCommand(raw, `commands.${index}`));

  try {
    for (const cmd of commands) assertPayloadDepthAllowed(cmd.payload);
    for (const cmd of commands) assertPatAllowed(user, cmd.type);
    for (const cmd of commands) assertWriteEntryAllowed(registry, user, cmd.type);
    const result = await dispatcher.batch(commands, user, requestId);
    if (!result.isSuccess) {
      const failedType =
        result.failedIndex != null ? commands[result.failedIndex]?.type : undefined;
      return batchFailureResponse(c, result, failedType);
    }
    return c.json(result);
  } catch (e) {
    // single "type" doesn't apply to a batch; command types keep the fault context.
    return writeErrorResponse(c, toKumiko(e), commands.map((cmd) => cmd.type).join(","));
  }
}

// Keeps failedIndex + results alongside the error envelope so callers can tell which command
// failed and inspect the partial results of the successful commands before the rollback.
function batchFailureResponse(
  c: Context,
  result: Extract<BatchResult, { isSuccess: false }>,
  failedType: string | undefined,
) {
  const err = reraiseAsKumikoError(result.error);
  const requestId = requestContext.get()?.requestId;
  logServerFault(err, requestId, failedType);
  const { error } = serializeError(err, requestId, requestContext.get()?.errorDocs);
  setRetryAfterHeader(c, err);
  return jsonResponse(
    c,
    {
      isSuccess: false,
      error,
      failedIndex: result.failedIndex,
      results: result.results.map((entry) =>
        entry.isSuccess ? entry : { ...entry, error: toClientWriteErrorInfo(entry.error) },
      ),
    },
    toContentfulStatus(err.httpStatus),
  );
}

async function handleQuery(c: Context, dispatcher: Dispatcher, registry: Registry) {
  const user = getUser(c);
  const body = await readDispatchBody(c);

  try {
    const result = await runGatedQuery(dispatcher, registry, user, body.type, body.payload);
    return jsonResponse(c, { data: result });
  } catch (e) {
    return queryErrorResponse(c, toKumiko(e), body.type);
  }
}

async function handleQueryBatch(c: Context, dispatcher: Dispatcher, registry: Registry) {
  const user = getUser(c);
  const body = await readJsonObject(c);
  const rawQueries = body["queries"];

  if (!Array.isArray(rawQueries)) {
    return queryErrorResponse(c, invalidBodyError("queries", "array", typeof rawQueries));
  }
  if (rawQueries.length === 0 || rawQueries.length > QUERY_BATCH_MAX_SIZE) {
    return queryErrorResponse(
      c,
      new ValidationError({
        fields: [
          {
            path: "queries",
            code: rawQueries.length === 0 ? "too_small" : "too_big",
            i18nKey: "errors.validation.invalid_value",
            params: { minItems: 1, maxItems: QUERY_BATCH_MAX_SIZE },
          },
        ],
      }),
    );
  }

  const signal = requestContext.get()?.signal ?? c.req.raw.signal;
  const results = await mapWithConcurrency(
    rawQueries,
    QUERY_BATCH_CONCURRENCY,
    async (raw, index): Promise<QueryBatchSlot> => {
      // skip: client hung up, the response is 499 and no further query should start
      if (signal.aborted) return failedSlot(toKumiko(signal.reason), undefined, false);
      let type: string | undefined;
      try {
        const entry = parseDispatchCommand(raw, `queries.${index}`);
        type = entry.type;
        const data = await runGatedQuery(dispatcher, registry, user, type, entry.payload);
        return { data };
      } catch (e) {
        const err = toKumiko(e);
        return failedSlot(err, type, !isClientAbort(err));
      }
    },
  );

  if (signal.aborted) return clientAbortResponse(c, requestContext.get()?.requestId);
  return jsonResponse(c, { results });
}

async function handleCommand(c: Context, dispatcher: Dispatcher, registry: Registry) {
  const user = getUser(c);
  const body = await readDispatchBody(c);

  try {
    assertPayloadDepthAllowed(body.payload);
    assertPatAllowed(user, body.type);
    assertWriteEntryAllowed(registry, user, body.type);
    await dispatcher.command(body.type, body.payload, user);
    return c.json({ ok: true }, 202);
  } catch (e) {
    return queryErrorResponse(c, toKumiko(e), body.type);
  }
}

// Dispatcher-driven SSE, full auth/CSRF/rate-limit chain (unlike the
// broker-based /sse route). Frame contract for clients: StreamFrame.chunk
// (one per yielded value, JSON-encoded), .ping (heartbeat, empty data),
// .done (terminal, empty data), .error (terminal, JSON error envelope —
// only reachable once the stream is already open, i.e. failures from the
// second chunk onward). The generator's first `.next()` — which runs the
// dispatch gates (feature/rate-limit/access/validation) plus the handler's
// first yield — is raced against a heartbeat timeout BEFORE streamSSE, so
// a gate failure that settles in time maps to its real HTTP status via
// queryErrorResponse instead of a flushed-200 error frame.
async function handleStream(c: Context, dispatcher: Dispatcher, heartbeatMs: number) {
  const user = getUser(c);
  const body = await readDispatchBody(c);
  const requestId = requestContext.get()?.requestId;

  let generator: AsyncGenerator<unknown>;
  try {
    assertPayloadDepthAllowed(body.payload);
    assertPatAllowed(user, body.type);
    generator = dispatcher.stream(body.type, body.payload, user, {
      tokenExpiresAtSec: getAuthTokenExpiry(c),
    });
  } catch (e) {
    return queryErrorResponse(c, toKumiko(e), body.type);
  }

  const signal = c.req.raw.signal;
  const { firstPull, settledInTime } = await pullFirstFrame(generator, signal, heartbeatMs);

  if (settledInTime) {
    try {
      await firstPull;
    } catch (e) {
      return queryErrorResponse(c, toKumiko(e), body.type);
    }
  }

  if (signal.aborted) {
    // Fire-and-forget: settledInTime === false means firstPull is by
    // definition still pending — V8 queues a .return() request behind an
    // in-flight .next(), so awaiting here would block the response until
    // that pending pull resolves (which may be never for an idle stream).
    void generator.return(undefined).catch(() => {});
    return closedRequestResponse(c);
  }

  return streamSSE(c, async (stream) => {
    stream.onAbort(() => {
      void generator.return(undefined).catch(() => {});
    });

    try {
      await pumpStream(stream, generator, heartbeatMs, firstPull);
    } catch (e) {
      const err = toKumiko(e);
      logServerFault(err, requestId, body.type);
      const { error } = serializeError(err, requestId, requestContext.get()?.errorDocs);
      await stream.writeSSE({ event: StreamFrame.error, data: stringifyJson(error) });
    }
  });
}

async function pullFirstFrame(
  generator: AsyncGenerator<unknown>,
  signal: AbortSignal,
  timeoutMs: number,
) {
  // stream.onAbort() only exists once streamSSE opens the response. Hooking the
  // raw request signal lets a client disconnect during the pre-pull still reclaim
  // the generator instead of leaking a Redis subscription/DB cursor held open
  // inside its still-unresolved first `.next()`.
  const onPrePullAbort = () => void generator.return(undefined).catch(() => {});
  signal.addEventListener("abort", onPrePullAbort);

  const firstPull = generator.next();
  let prePullTimer: ReturnType<typeof setTimeout> | undefined;
  const settledInTime = await Promise.race([
    firstPull.then(() => true).catch(() => true),
    new Promise<false>((resolve) => {
      prePullTimer = setTimeout(() => resolve(false), timeoutMs);
    }),
  ]);
  clearTimeout(prePullTimer);
  signal.removeEventListener("abort", onPrePullAbort);
  return { firstPull, settledInTime };
}

// A failed slot carries the status /api/query would answer, so the client keeps the error class.
type QueryBatchSlot =
  | { readonly data: unknown }
  | (ReturnType<typeof serializeError> & { readonly httpStatus: number });

function failedSlot(err: KumikoError, type: string | undefined, log: boolean): QueryBatchSlot {
  const requestId = requestContext.get()?.requestId;
  if (log) logServerFault(err, requestId, type);
  return {
    ...serializeError(err, requestId, requestContext.get()?.errorDocs),
    httpStatus: toContentfulStatus(err.httpStatus),
  };
}

// The gate chain of every client query dispatch, shared by /query and /query-batch.
async function runGatedQuery(
  dispatcher: Dispatcher,
  registry: Registry,
  user: SessionUser,
  type: string,
  payload: unknown,
): Promise<unknown> {
  assertPayloadDepthAllowed(payload);
  assertPatAllowed(user, type);
  assertQueryEntryAllowed(registry, type);
  return dispatcher.query(type, payload, user);
}

export type SseWriter = {
  readonly writeSSE: (message: { readonly event: string; readonly data: string }) => Promise<void>;
};

// Races each generator.next() against a heartbeat timer so an idle handler keeps the SSE connection alive.
export async function pumpStream(
  stream: SseWriter,
  generator: AsyncGenerator<unknown>,
  heartbeatMs: number,
  // Pending (or already-settled) first `.next()` — see the /api/stream route,
  // which races this against a heartbeat timeout before opening streamSSE.
  firstPull?: Promise<IteratorResult<unknown>>,
): Promise<void> {
  let pending = firstPull ?? generator.next();
  try {
    while (true) {
      let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
      const heartbeat = new Promise<"heartbeat">((resolve) => {
        heartbeatTimer = setTimeout(() => resolve("heartbeat"), heartbeatMs);
      });
      let outcome: Awaited<typeof pending> | "heartbeat";
      try {
        outcome = await Promise.race([pending, heartbeat]);
      } finally {
        clearTimeout(heartbeatTimer);
      }

      if (outcome === "heartbeat") {
        await stream.writeSSE({ event: StreamFrame.ping, data: "" });
        continue;
      }
      if (outcome.done) break;
      await stream.writeSSE({
        event: StreamFrame.chunk,
        data: stringifyJson(outcome.value ?? null),
      });
      pending = generator.next();
    }
    await stream.writeSSE({ event: StreamFrame.done, data: "" });
  } finally {
    // Fire-and-forget: if writeSSE threw mid-loop, `pending` (the last
    // generator.next()) may still be unresolved — V8 queues .return()
    // behind an in-flight .next(), so awaiting here would hang until that
    // pull settles (which may be never for a handler stuck on a dead
    // Redis/DB subscription the disconnect just orphaned).
    void generator.return(undefined).catch(() => {});
  }
}

function jsonResponse(c: Context, body: unknown, status: ContentfulStatusCode = 200) {
  return c.body(stringifyJson(body), status, { "Content-Type": "application/json" });
}

// Query filters with an impossible date fail in Postgres (22007/22008); same 400 as on writes.
const toKumiko = wrapToKumiko;

// Nesting cap for request payloads — an object-walk, not a string/byte
// check, since an attacker fully controls whitespace/formatting and a
// minified deeply-nested payload can stay well under the byte limit while
// still blowing the stack on recursive Zod parsing / jsonb serialization.
export const MAX_PAYLOAD_DEPTH = 20;

function payloadDepth(value: unknown, depth: number): number {
  if (depth > MAX_PAYLOAD_DEPTH || value === null || typeof value !== "object") {
    return depth;
  }
  const children = Array.isArray(value) ? value : Object.values(value);
  let max = depth;
  for (const child of children) {
    const childDepth = payloadDepth(child, depth + 1);
    if (childDepth > max) max = childDepth;
    if (max > MAX_PAYLOAD_DEPTH) break;
  }
  return max;
}

function invalidBodyError(path: string, expected: string, received: string): ValidationError {
  return new ValidationError({
    fields: [
      {
        path,
        code: "invalid_type",
        i18nKey: "errors.validation.invalid_type",
        params: { expected, received },
      },
    ],
  });
}

// Malformed or non-object JSON is a client error; letting c.req.json() throw
// would surface as an unclassified 500. Callers validate the fields they read.
async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  if (raw === undefined) throw invalidBodyError("body", "json", "malformed");
  if (!isPlainObject(raw)) {
    throw invalidBodyError("body", "object", raw === null ? "null" : typeof raw);
  }
  return raw;
}

function parseRequestId(raw: unknown): string | undefined {
  if (raw === undefined || typeof raw === "string") return raw;
  throw invalidBodyError("requestId", "string", typeof raw);
}

type DispatchCommandInput = { readonly type: string; readonly payload: unknown };

// `path` prefixes the reported field path; empty for a top-level body.
function parseDispatchCommand(raw: unknown, path: string): DispatchCommandInput {
  const at = (key: string) => (path === "" ? key : `${path}.${key}`);
  if (!isPlainObject(raw)) {
    throw invalidBodyError(
      path === "" ? "body" : path,
      "object",
      raw === null ? "null" : typeof raw,
    );
  }
  const type = raw["type"];
  if (typeof type !== "string" || type === "") {
    throw invalidBodyError(at("type"), "string", typeof type);
  }
  return { type, payload: raw["payload"] };
}

async function readDispatchBody(
  c: Context,
): Promise<{ type: string; payload: unknown; requestId?: string }> {
  const body = await readJsonObject(c);
  const command = parseDispatchCommand(body, "");
  return { ...command, requestId: parseRequestId(body["requestId"]) };
}

// Rejects payloads nested deeper than MAX_PAYLOAD_DEPTH before they reach
// per-handler Zod validation — recursive Zod parsing (and any downstream
// jsonb serialization of custom-fields payloads) walks the same object
// graph an attacker controls, so an uncapped depth is a stack-overflow /
// CPU-DoS vector even under the 1MB body-byte limit.
export function assertPayloadDepthAllowed(payload: unknown): void {
  if (payloadDepth(payload, 0) > MAX_PAYLOAD_DEPTH) {
    throw new ValidationError({
      fields: [
        {
          path: "payload",
          code: "too_deep",
          i18nKey: "errors.validation.payload_too_deep",
          params: { maxDepth: MAX_PAYLOAD_DEPTH },
        },
      ],
    });
  }
}

// PAT scope enforcement at the API boundary. No-op for cookie/JWT users
// (user.pat undefined → unrestricted). For a PAT-authenticated request the
// dispatch type must match one of the token's granted-scope QN globs, else
// 403 — fail-closed, thrown so each route's existing catch shapes the body.
function assertPatAllowed(user: SessionUser, type: string): void {
  if (user.pat && !patAllows(user.pat.allowedQns, type)) {
    throw new AccessDeniedError({
      message: `personal access token scope does not permit ${type}`,
      details: { handler: type, scopes: user.pat.scopes },
    });
  }
}

// The generic HTTP entry is the trust boundary for client dispatches; server code (auth routes,
// ctx.dispatch, jobs, extra routes) calls the dispatcher directly and is not gated here.
function assertNotDispatchOnly(
  handler: { readonly dispatchOnly?: boolean } | undefined,
  type: string,
): void {
  if (handler?.dispatchOnly) throw new NotFoundError("handler", type);
}

export function assertQueryEntryAllowed(registry: Registry, type: string): void {
  assertNotDispatchOnly(registry.getQueryHandler(type), type);
}

function assertWriteEntryAllowed(registry: Registry, user: SessionUser, type: string): void {
  const handler = registry.getWriteHandler(type);
  // skip: unknown type, the dispatcher answers with its own 404.
  if (!handler) return;
  assertNotDispatchOnly(handler, type);
  // A handler the anonymous role cannot call keeps the dispatcher's 401, which clients key on.
  const anonymousMayCall = isSystemAnchoredAnonymous(user) && hasAccess(user, handler.access);
  if (anonymousMayCall && handler.tenantlessAnonymous !== true) {
    throw new UnprocessableError("tenant_required" satisfies MiddlewareRejectCode, {
      message: `anonymous write ${type} has no tenant; only tenantlessAnonymous handlers run under the system tenant`,
      i18nKey: "auth.errors.tenantRequired",
      details: { handler: type },
    });
  }
}

function isSystemAnchoredAnonymous(user: SessionUser): boolean {
  return isAnonymousSessionUser(user) && user.tenantId === SYSTEM_TENANT_ID;
}
