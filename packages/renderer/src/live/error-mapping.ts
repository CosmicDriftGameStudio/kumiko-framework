import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { rendererWarn } from "../dev-console.ts";
import { buildNetworkError } from "../headless/dispatcher/network-error.ts";
import type { DispatcherError, FieldIssue } from "../headless/index.ts";
import { readActiveTenantName } from "./active-tenant.ts";

export { buildNetworkError };

// The server returns failure envelopes whose shape is nearly — but not
// exactly — DispatcherError. Kumiko's error-contract (see
// packages/framework/src/errors/) ships `code`, `httpStatus`, `i18nKey`,
// `message`, optional `i18nParams`, `details`, `requestId`, `timestamp`.
// DispatcherError is the client's trimmed view: timestamp is irrelevant
// for rendering, the rest maps 1:1. This module keeps the mapping in one
// place so a server-contract change (new field, renamed key) surfaces
// here with a typed error.

// Server's failure envelope, as serialized over JSON.
type ServerErrorInfo = {
  readonly code: string;
  readonly httpStatus: number;
  readonly i18nKey: string;
  readonly i18nParams?: Readonly<Record<string, unknown>>;
  readonly message: string;
  readonly details?: unknown;
  readonly docsUrl?: string;
  readonly requestId?: string;
  readonly timestamp?: string;
};

// Narrow cast into the DispatcherError shape. Pass-through for everything
// except `details.fields`, which we normalize: the server uses
// ValidationFieldIssue (path/code/i18nKey/params), which is structurally
// identical to FieldIssue — but we re-build it so a future field-addition
// on either side forces a compile error here, the right place to update.
export function mapServerError(serverError: ServerErrorInfo): DispatcherError {
  const normalizedDetails = normalizeDetails(serverError.details, serverError.i18nKey);
  return {
    code: serverError.code,
    httpStatus: serverError.httpStatus,
    ...textOf(serverError),
    message: serverError.message,
    ...(normalizedDetails && { details: normalizedDetails }),
    ...(serverError.docsUrl && { docsUrl: serverError.docsUrl }),
    ...(serverError.requestId && { requestId: serverError.requestId }),
  };
}

// The server compares ids only; the page knows the name of the tenant it was opened in.
function textOf(serverError: ServerErrorInfo): Pick<DispatcherError, "i18nKey" | "i18nParams"> {
  const current = serverError.code === "tenant_mismatch" ? readActiveTenantName() : undefined;
  if (current !== undefined) {
    return { i18nKey: "auth.errors.tenantMismatchNamed", i18nParams: { current } };
  }
  return {
    i18nKey: serverError.i18nKey,
    ...(serverError.i18nParams && { i18nParams: serverError.i18nParams }),
  };
}

function normalizeDetails(details: unknown, i18nKey: string): DispatcherError["details"] {
  if (!isPlainObject(details)) return undefined;
  const { fields, ...otherDetails } = details;
  if (!Array.isArray(fields)) {
    // Details without fields still pass through — non-validation errors
    // (rate-limit, version-conflict, ...) carry their own structured
    // payload here.
    return otherDetails;
  }
  const reason = otherDetails["reason"];
  const mappedFields: FieldIssue[] = [];
  for (const r of fields) {
    // A reasoned denial (field_approval_required) names its fields as plain strings; the
    // envelope's reason and text then apply to each of them.
    if (typeof r === "string" && typeof reason === "string") {
      mappedFields.push({ path: r, code: reason, i18nKey });
      continue;
    }
    if (!isPlainObject(r)) {
      // Server sent a non-object entry in details.fields — contract
      // breach (ValidationFieldIssue shape is required). Warn so the
      // skip doesn't hide a broken server build.
      rendererWarn("[dispatcher-live] dropping malformed field issue (not an object):", r);
      continue;
    }
    if (
      typeof r["path"] !== "string" ||
      typeof r["code"] !== "string" ||
      typeof r["i18nKey"] !== "string"
    ) {
      // Entry is an object but missing required keys — same reasoning.
      rendererWarn("[dispatcher-live] dropping malformed field issue (missing keys):", r);
      continue;
    }
    mappedFields.push({
      path: r["path"],
      code: r["code"],
      i18nKey: r["i18nKey"],
      ...(isPlainObject(r["params"]) && { params: r["params"] }),
    });
  }
  return { ...otherDetails, fields: mappedFields };
}

// Abort-specific error — used when the caller canceled via AbortSignal.
// Distinct code so a form submit that was cancelled because the user
// closed the modal doesn't toast "network error" (confusing).
export function buildAbortError(): DispatcherError {
  return {
    code: "aborted",
    httpStatus: 0,
    i18nKey: "dispatcher.errors.aborted",
    message: "request was aborted",
  };
}
