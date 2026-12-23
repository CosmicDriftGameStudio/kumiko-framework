import type { JobTriggerEvent } from "@cosmicdrift/kumiko-types/handlers";
import type { SerializedTraceContext, Tracer } from "@cosmicdrift/kumiko-types/observability";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { requestContext } from "../api/request-context.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { isPersonalDataGated } from "../pipeline/write-origin.ts";

// Shape-checked after the BullMQ/Redis JSON round-trip. Unlike `_writeOrigin`
// (a security-relevant escape hatch that must fail the run closed), a
// malformed `_triggerEvent` only costs an idempotency-key convenience — the
// run proceeds without it rather than failing over what would be a framework
// bug, not untrusted input.
export function isJobTriggerEvent(value: unknown): value is JobTriggerEvent {
  if (!isPlainObject(value)) return false;
  if (typeof value["id"] !== "string") return false;
  if (typeof value["aggregateId"] !== "string") return false;
  const headers = value["headers"];
  if (typeof headers !== "object" || headers === null) return false;
  return Object.values(headers).every(
    (v) => typeof v === "string" || typeof v === "number" || typeof v === "boolean",
  );
}

// A payload's own `_writeOrigin` is never trusted; only the ambient gated origin is stamped.
export function stampGatedWriteOrigin(data: Record<string, unknown>): void {
  delete data["_writeOrigin"];
  const origin = requestContext.get()?.writeOrigin;
  if (origin && isPersonalDataGated(origin)) {
    data["_writeOrigin"] = origin;
  }
}

// Serialized trace context lives under this key in the BullMQ job data.
// Leading underscore matches the existing internal-meta convention
// (_triggeredById, _tenantId, _payload).
export const TRACE_CONTEXT_KEY = "_traceContext";

export function readTraceContext(
  data: Record<string, unknown>,
): SerializedTraceContext | undefined {
  const raw = data[TRACE_CONTEXT_KEY];
  if (!raw || typeof raw !== "object") return undefined;
  const ctx = raw as Partial<SerializedTraceContext>; // @cast-boundary engine-payload
  if (!ctx.traceId || !ctx.spanId) return undefined;
  return { traceId: ctx.traceId, spanId: ctx.spanId };
}

export function captureTraceContext(tracer: Tracer): SerializedTraceContext | undefined {
  const span = tracer.getActiveSpan();
  if (!span?.traceId) return undefined;
  return { traceId: span.traceId, spanId: span.spanId };
}

export function handlerPayloadOf(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !key.startsWith("_")));
}

export function tenantIdOfJobData(data: Record<string, unknown>): string {
  return (
    (data["_tenantId"] as string | undefined) ?? // @cast-boundary dynamic-key
    (data["tenantId"] as string | undefined) ?? // @cast-boundary dynamic-key
    SYSTEM_TENANT_ID
  );
}
