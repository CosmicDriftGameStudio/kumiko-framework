import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { KumikoError } from "../errors/index.ts";
import { serializeError } from "../errors/serialize.ts";
import { createFallbackLogger, scrubLogText } from "../logging/index.ts";
import { scrubLogValue } from "../logging/scrub.ts";
import { wrapToKumiko } from "../pipeline/dispatcher-utils.ts";
import { toContentfulStatus } from "./contentful-status.ts";
import { requestContext } from "./request-context.ts";

// Non-standard but widely used for "client hung up" — distinct from a real
// 5xx so a disconnect never gets logged as a server fault.
const CLIENT_CLOSED_REQUEST_STATUS = 499;

export function closedRequestResponse(c: Context) {
  return c.body(null, CLIENT_CLOSED_REQUEST_STATUS as ContentfulStatusCode); // @cast-boundary third-party-type-gap — non-standard client-closed-request status, Hono's union doesn't include it
}

// Log levels that silence the 4xx tier. Checked here and not in the logger
// because this module uses the console fallback, which pino's level never
// reaches — LOG_LEVEL is the volume knob for client faults.
const FAULT_LOG_SILENCED_LEVELS = new Set(["error", "fatal", "silent"]);

// `type` is client-supplied on an unknown-handler 404, so cap it before it
// reaches the log — an unbounded field would let a caller flood the sink.
const MAX_LOGGED_TYPE_LENGTH = 120;

// The body's `type` is only typed as string — a client can send an object, and
// a throw from inside the fault logger would turn a clean 4xx into a 500.
function loggableType(type: unknown): string | undefined {
  return typeof type === "string" ? type.slice(0, MAX_LOGGED_TYPE_LENGTH) : undefined;
}

function clientFaultLoggingEnabled(): boolean {
  return !FAULT_LOG_SILENCED_LEVELS.has(process.env["LOG_LEVEL"] ?? "");
}

// A failing request must leave a trace even when it ends in 4xx — a paid
// external call that 422s was invisible before. Status, error
// code and duration only: message/details/stack can carry submitted values.
function logClientWarn(
  message: string,
  requestId: string | undefined,
  type: unknown,
  fields: { status: number; code?: string },
): void {
  if (!clientFaultLoggingEnabled()) {
    // skip: LOG_LEVEL silences the 4xx tier — the deployment opted out of client-fault volume
    return;
  }
  const startedAt = requestContext.get()?.startedAt;
  createFallbackLogger("api").warn(message, {
    requestId,
    type: loggableType(type),
    ...fields,
    ...(startedAt === undefined ? {} : { durationMs: Math.round(performance.now() - startedAt) }),
  });
}

function logClientFault(err: KumikoError, requestId: string | undefined, type?: unknown): void {
  logClientWarn("handler rejected", requestId, type, { status: err.httpStatus, code: err.code });
}

// Identity-checked against THIS request's signal — signal.aborted alone
// would also match a real 5xx that happens to race a disconnect.
export function isClientAbort(err: KumikoError): boolean {
  const signal = requestContext.get()?.signal;
  return signal?.aborted === true && err.cause !== undefined && err.cause === signal.reason;
}

function scrubOptionalText(text: string | undefined): string | undefined {
  return text === undefined ? undefined : scrubLogText(text);
}

// Unexpected server faults (5xx) carry their diagnostic stack only on the
// in-process error — serializeError strips cause/details from the wire body.
// Without this a wrapped throw (InternalError{cause}) returns a 500 with zero
// log lines, leaving ops nothing to debug (the bug this guards). 4xx take the
// redacted `warn` line above instead. `type` is the only handler
// discriminator — every request hits the same /api/{query,command} path.
export function logServerFault(
  err: KumikoError,
  requestId: string | undefined,
  type?: unknown,
): void {
  if (err.httpStatus < 500) {
    logClientFault(err, requestId, type);
    // skip: 4xx already logged on warn by logClientFault — the error level stays 5xx-only
    return;
  }
  const cause = err.cause;
  createFallbackLogger("api").error("handler failed", {
    requestId,
    type: loggableType(type),
    code: err.code,
    message: scrubLogText(err.message),
    cause: cause instanceof Error ? scrubLogText(cause.message) : scrubLogValue(cause),
    stack: scrubOptionalText(cause instanceof Error ? cause.stack : err.stack),
  });
}

// Same floor of 1 as the rate-limit middleware: "Retry-After: 0" invites an instant retry loop.
export function setRetryAfterHeader(c: Context, err: KumikoError): void {
  // skip: most errors carry no retry hint, so the response gets no Retry-After header
  if (err.retryAfterSeconds === undefined) return;
  c.header("Retry-After", String(Math.max(1, Math.ceil(err.retryAfterSeconds))));
}

// For /write + /batch: keep the isSuccess flag so clients can flip on a single
// boolean (mirrors the success shape). The actual error body is the
// error-contract payload nested under .error.
export function writeErrorResponse(c: Context, err: KumikoError, type?: unknown) {
  const requestId = requestContext.get()?.requestId;
  logServerFault(err, requestId, type);
  const { error } = serializeError(err, requestId, requestContext.get()?.errorDocs);
  setRetryAfterHeader(c, err);
  return c.json({ isSuccess: false, error }, toContentfulStatus(err.httpStatus));
}

export function clientAbortResponse(c: Context, requestId: string | undefined, type?: unknown) {
  logClientWarn("request aborted by client", requestId, type, {
    status: CLIENT_CLOSED_REQUEST_STATUS,
  });
  return closedRequestResponse(c);
}

// For /query + /command: no isSuccess on success (just { data } / {ok}), so we
// keep the same lean shape on failure — only the `error` key.
export function queryErrorResponse(c: Context, err: KumikoError, type?: unknown) {
  const requestId = requestContext.get()?.requestId;
  if (isClientAbort(err)) return clientAbortResponse(c, requestId, type);
  logServerFault(err, requestId, type);
  const body = serializeError(err, requestId, requestContext.get()?.errorDocs);
  setRetryAfterHeader(c, err);
  return c.json(body, toContentfulStatus(err.httpStatus));
}

// A raw throw under the request signal (signal.throwIfAborted(), an aborted
// fetch) is the signal's own reason or wraps it as `cause`.
function isRequestAbortError(err: Error, signal: AbortSignal): boolean {
  return signal.aborted && (err === signal.reason || err.cause === signal.reason);
}

// Root `app.onError`: whatever a route rethrows instead of shaping itself.
// Without it Hono's default handler console.error()s the bare error and
// answers an unclassified 500 — including for a client that simply hung up.
// requestContext only exists under /api/*, so the abort check reads the raw
// request signal.
export function handleUncaughtRouteError(err: Error, c: Context): Response | Promise<Response> {
  if (err instanceof HTTPException) return err.getResponse();
  const requestId = requestContext.get()?.requestId;
  if (isRequestAbortError(err, c.req.raw.signal)) return clientAbortResponse(c, requestId);
  const kumikoError = wrapToKumiko(err);
  logServerFault(kumikoError, requestId);
  setRetryAfterHeader(c, kumikoError);
  return c.json(
    serializeError(kumikoError, requestId, requestContext.get()?.errorDocs),
    toContentfulStatus(kumikoError.httpStatus),
  );
}
