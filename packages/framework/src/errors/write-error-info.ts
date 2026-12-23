import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type {
  WriteErrorInfo,
  WriteFailure,
} from "@cosmicdrift/kumiko-types/write-error-info-types";
import { NotFoundError, UnprocessableError, ValidationError } from "./classes.ts";
import { VERSION_CONFLICT_CODE } from "./error-codes.ts";
import { KumikoError } from "./kumiko-error.ts";
import { FrameworkReasons } from "./reasons.ts";
import {
  exposesCauseDetails,
  GENERIC_INTERNAL_ERROR_MESSAGE,
  hidesInternalErrorText,
} from "./serialize.ts";
import { buildInvalidTransitionDetails } from "./transition-details.ts";

// Re-exported so a caller importing this module directly (instead of via
// the `./errors` barrel, which already re-exports these by name) still
// gets the types — explicit, not a wildcard: this module isn't a public
// subpath export (see package.json `exports`), so the only readers are
// framework-internal.
export type { WriteErrorInfo, WriteFailure };

// Convenience for call sites that return a failed WriteResult. Keeps the
// pattern `return writeFailure(new NotFoundError(...))` compact so handlers
// and the CrudExecutor don't need to spell out the shape each time.
export function writeFailure(err: KumikoError): WriteFailure {
  return { isSuccess: false, error: toWriteErrorInfo(err) };
}

// A failed WriteResult carries WriteErrorInfo, not the VersionConflictError instance, so the
// code is the only marker left; callers retry or re-check on it instead of comparing strings.
export function isVersionConflict<TData>(result: WriteResult<TData>): result is WriteFailure {
  return !result.isSuccess && result.error.code === VERSION_CONFLICT_CODE;
}

// The executor reports a unique-index race as a WriteFailure(unique_violation)
// whose details name the violated constraint.
export function isUniqueConstraintFailure(failure: WriteFailure, constraint: string): boolean {
  return (
    propertyOf(failure.error, "code") === "unique_violation" &&
    propertyOf(propertyOf(failure.error, "details"), "constraintName") === constraint
  );
}

// Focused convenience for the two most common handler failures: "X not found"
// (typed 404) and "business rule violated: REASON" (typed 422 with the reason
// string surfaced in details.reason — the positional `reason` always wins
// over a same-named key in `details`, so passing an unrelated `reason` there
// by mistake can't shadow the slug). Reach for the concrete classes when you
// need richer payload — these two cover the bulk of handler code.
export function failNotFound(entity: string, id?: number | string): WriteFailure {
  return writeFailure(new NotFoundError(entity, id));
}

export function failUnprocessable(
  reason: string,
  details?: Readonly<Record<string, unknown>> & { readonly reason?: never },
): WriteFailure {
  return writeFailure(new UnprocessableError(reason, details ? { details } : undefined));
}

export function failField(
  path: string,
  code: string,
  i18nKey: string,
  params?: Readonly<Record<string, unknown>>,
): WriteFailure {
  return writeFailure(
    new ValidationError({ fields: [{ path, code, i18nKey, ...(params && { params }) }] }),
  );
}

/**
 * Convenience for state-transition rejects: produces a WriteFailure with
 * reason="invalid_transition", a structured `from`/`to`/`allowed` detail
 * block, and a readable message. This pattern recurs in publicstatus
 * maintenance and existing state-machine helpers, so the helper collects it
 * in one call instead of requiring three manual detail fields.
 *
 * `allowed` is typically `MAINTENANCE_TRANSITIONS.allowedFrom(from)`.
 */
export function failTransition(from: string, to: string, allowed: readonly string[]): WriteFailure {
  return writeFailure(
    new UnprocessableError(FrameworkReasons.invalidTransition, {
      i18nKey: "errors.invalidTransition",
      details: buildInvalidTransitionDetails(from, to, allowed),
    }),
  );
}

// The cause travels out-of-band, keyed on the info object's identity: a field
// on WriteErrorInfo would leak the underlying Error into the /batch failure
// body and the idempotency cache, both of which serialize the info to JSON.
// A cache replay yields a fresh object without an entry, so no cause there.
const causeByWriteErrorInfo = new WeakMap<WriteErrorInfo, Error>();

export function toWriteErrorInfo(err: KumikoError): WriteErrorInfo {
  // In dev/test surface the cause-snapshot through `details` so the
  // HTTP response carries something useful. Without this, internal_error
  // crashes round-trip through WriteErrorInfo (no cause field) and come
  // back to the client as a bare `{ message: "internal error" }` —
  // identical user-experience to a misconfigured prod, just slower
  // because the dev has to add try/catch + console.log to find the
  // actual stack. Same gating as serializeError.
  const causeDetails =
    err.details === undefined && err.code === "internal_error" && err.cause instanceof Error
      ? exposesCauseDetails()
        ? {
            causeName: err.cause.name,
            causeMessage: err.cause.message,
            ...(err.cause.stack && {
              causeStack: err.cause.stack.split("\n").slice(0, 8).join("\n"),
            }),
          }
        : undefined
      : undefined;
  const effectiveDetails = err.details ?? causeDetails;
  const info: WriteErrorInfo = {
    code: err.code,
    httpStatus: err.httpStatus,
    i18nKey: err.i18nKey,
    message: err.message,
    ...(err.i18nParams && { i18nParams: err.i18nParams }),
    ...(effectiveDetails !== undefined && { details: effectiveDetails }),
    ...(err.retryAfterSeconds !== undefined && { retryAfterSeconds: err.retryAfterSeconds }),
  };
  if (err.cause instanceof Error) causeByWriteErrorInfo.set(info, err.cause);
  return info;
}

export function toClientWriteErrorInfo(info: WriteErrorInfo): WriteErrorInfo {
  if (!hidesInternalErrorText(info.code)) return info;
  return {
    code: info.code,
    httpStatus: info.httpStatus,
    i18nKey: info.i18nKey,
    message: GENERIC_INTERNAL_ERROR_MESSAGE,
    ...(info.retryAfterSeconds !== undefined && { retryAfterSeconds: info.retryAfterSeconds }),
  };
}

// Reconstitutes an error from WriteErrorInfo so command() (throw-based) can
// keep raising a KumikoError after the batch returned structural data. The
// concrete subclass identity is lost here — callers can still read code /
// httpStatus / details but `instanceof NotFoundError` won't work. That's OK:
// the HTTP layer keys off code + httpStatus, not class identity.
export function reraiseAsKumikoError(info: WriteErrorInfo): KumikoError {
  return new ReraisedError(info, causeByWriteErrorInfo.get(info));
}

class ReraisedError extends KumikoError {
  readonly code: string;
  readonly httpStatus: number;

  constructor(info: WriteErrorInfo, cause?: Error) {
    super({
      message: info.message,
      i18nKey: info.i18nKey,
      ...(info.i18nParams && { i18nParams: info.i18nParams }),
      ...(info.details !== undefined && { details: info.details }),
      ...(info.retryAfterSeconds !== undefined && { retryAfterSeconds: info.retryAfterSeconds }),
      ...(cause && { cause }),
    });
    this.code = info.code;
    this.httpStatus = info.httpStatus;
  }
}
