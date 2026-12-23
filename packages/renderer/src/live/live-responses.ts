import type { BatchResult, DispatcherError, WriteResult } from "../headless/index.ts";
import { batchEnvelopeSchema, errorOnlyEnvelopeSchema, type ServerErrorLike } from "./envelopes.ts";
import { buildNetworkError, mapServerError } from "./error-mapping.ts";

export type CallOutcome =
  | { readonly ok: true; readonly body: unknown; readonly status: number }
  | {
      readonly ok: false;
      readonly networkFailure: DispatcherError;
      // Set when the server answered but the body was not JSON.
      readonly status?: number;
    };

export function buildUnexpectedShapeError(status: number): DispatcherError {
  // The server did answer: keep its status so 401/5xx handling still applies.
  return { ...buildNetworkError(`unexpected response shape (${status})`), httpStatus: status };
}

// Middleware gates (csrf, origin, auth, rate limits) answer write and batch
// calls with a bare `{ error }`, without the isSuccess envelope.
export function gateOrShapeError(body: unknown, status: number): DispatcherError {
  const gateFailure = errorOnlyEnvelopeSchema.safeParse(body);
  return gateFailure.success
    ? mapServerErrorWithStatus(gateFailure.data.error, status)
    : buildUnexpectedShapeError(status);
}

// Same envelope as write, see normalizeWriteResult.
export function normalizeBatchResponse(call: CallOutcome): BatchResult {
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

// The HTTP status carries the failure-status; the error body itself
// doesn't repeat it (serializeError drops httpStatus to keep the wire
// payload lean). Every envelope has to reinject it from Response.status,
// otherwise status-based checks like isSessionEndedError never match.
export function mapServerErrorWithStatus(
  error: ServerErrorLike,
  responseStatus: number,
): DispatcherError {
  return mapServerError({ ...error, httpStatus: error.httpStatus ?? responseStatus });
}
