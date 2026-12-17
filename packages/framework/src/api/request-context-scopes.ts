import { isPersonalDataGated, type WriteOrigin } from "@cosmicdrift/kumiko-types/event-store-types";
import type { AgentRisk } from "@cosmicdrift/kumiko-types/handlers";
import { AccessDeniedError, FrameworkReasons } from "../errors/index.ts";
import { requestContext } from "./request-context.ts";
import type { RequestContextData } from "./request-context-internals.ts";

// Request-scoped propagation. Populated by the HTTP middleware and by the
// event-dispatcher when it runs an MSP-apply, so ctx.events.append downstream
// automatically stamps the right provenance on every event it writes.
//
//   requestId     — unique per HTTP request (or Job run). Log correlation.
//   correlationId — the end-to-end business operation id; propagates across
//                   service boundaries and MSP causation chains. Comes from
//                   the `x-correlation-id` header if set, otherwise mirrors
//                   requestId (clients that don't set the header pay no
//                   penalty — a single HTTP call == one correlation).
//   causationId   — the events.id that triggered THIS execution. Null for
//                   root HTTP commands; set when an MSP-apply is running
//                   (event-dispatcher wraps the handler call). Together
//                   with correlationId, forms a causal DAG across streams.
//   signal        — AbortSignal from the underlying HTTP request. Aborts
//                   when the client disconnects (mobile back-press, tab
//                   close). Query/stream handlers check signal.aborted at
//                   chunk or query boundaries; runBatch (write dispatch)
//                   strips it before executing so a disconnect can't abort
//                   a transaction mid-commit. Undefined for non-HTTP
//                   entry-points (jobs, MSP-applies) and inside write batches.
// Public view: `run` would let a caller replace the request scope (entryHandler,
// writeOrigin), so only the read side is exposed through the /api barrel.
export const readonlyRequestContext: Pick<typeof requestContext, "get"> = {
  get: requestContext.get,
};

// Enter a scope that attributes every event written inside it. Keeps the
// surrounding request's ids so correlation survives, and mints fresh ones
// when there is no surrounding request (job-runner, event-dispatcher) —
// requestId/correlationId are mandatory, `get()` may be undefined.
export function runWithOrigin<T>(
  origin: {
    readonly feature?: string;
    readonly handler?: string;
    readonly entryHandler?: { readonly qn: string; readonly risk: AgentRisk };
  },
  fn: () => T,
): T {
  const current = requestContext.get();
  const requestId = current?.requestId ?? requestContext.generateId();
  return requestContext.run(
    {
      ...current,
      requestId,
      correlationId: current?.correlationId ?? requestId,
      feature: origin.feature,
      handler: origin.handler,
      // The outermost dispatch wins — a nested ctx.dispatch.write/writeAs must not
      // overwrite the entry handler that the irreversible-operation gate reads.
      entryHandler: current?.entryHandler ?? origin.entryHandler,
      chargedRateLimitBuckets: current?.entryHandler
        ? current.chargedRateLimitBuckets
        : new Set<string>(),
    },
    fn,
  );
}

export function isAgentToolCallScope(): boolean {
  return requestContext.get()?.agentToolCall === true;
}

// True for every token session: gates the tenant boundary and the escape-hatch grants alike.
// Gates tenantIdOverride, identity switches into another tenant, tenants.config(other), unsafeAllTenants.
export function isTokenBoundScope(): boolean {
  return requestContext.get()?.patId !== undefined;
}

// The framework's own auth steps (membership lookup, auth-claims hooks) dispatch app handlers
// (membershipQuery, handlers behind a claim lookup) that may be system-scope. They run without the
// token marker, for the session's own tenant only, so a token gets the same answer as at login;
// every other caller keeps the marker, so a token cannot reach those handlers through /api/query.
export function runAuthStepOutsideTokenScope<T>(tenantId: string, fn: () => T): T {
  const current = requestContext.get();
  if (current?.patId === undefined) return fn();
  if (current.tenantId !== tenantId) {
    throw new AccessDeniedError({
      message: "a token session never runs an auth step outside its own tenant",
      details: { reason: FrameworkReasons.tokenSessionTenantBound },
    });
  }
  const { patId: _patId, ...unmarked } = current;
  return requestContext.run({ ...unmarked, authStep: true }, fn);
}

function withoutIrreversibleExemption(data: RequestContextData): RequestContextData {
  const { irreversibleWithoutEntryHandler: _irreversibleWithoutEntryHandler, ...rest } = data;
  return rest;
}

// An ungated origin never mints a scope: seeds and boot writes keep their missing context.
// Hooks and nested dispatches run through here too, so a job's or consumer's irreversible-operation
// exception ends at this boundary and is never inherited by them.
export function runWithWriteOrigin<T>(origin: WriteOrigin, fn: () => T): T {
  const scope = requestContext.get();
  const current = scope && withoutIrreversibleExemption(scope);
  if (!isPersonalDataGated(origin)) {
    if (!current || (!scope?.writeOrigin && !scope?.irreversibleWithoutEntryHandler)) return fn();
    const { writeOrigin: _writeOrigin, ...rest } = current;
    return requestContext.run(rest, fn);
  }
  const requestId = current?.requestId ?? requestContext.generateId();
  return requestContext.run(
    {
      ...current,
      requestId,
      correlationId: current?.correlationId ?? requestId,
      writeOrigin: origin,
    },
    fn,
  );
}
