// What a failed chat call means for the user, without any provider text: the class decides the
// neutral reason shown to them and whether a retry hint exists.
//
// Client-safe: no node imports.

import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

export const PROVIDER_FAILURE_CLASSES = [
  "rate_limited",
  "unavailable",
  "timeout",
  "failed",
] as const;
export type ProviderFailureClass = (typeof PROVIDER_FAILURE_CLASSES)[number];

export type ProviderFailure = {
  readonly failureClass: ProviderFailureClass;
  /** Only for rate_limited, from the provider's Retry-After, capped. */
  readonly retryAfterSeconds?: number;
};

/** A provider asking for hours is not a hint a chat user can act on. */
export const MAX_RETRY_AFTER_SECONDS = 3600;

const TIMEOUT_ERROR_NAMES: ReadonlySet<string> = new Set([
  "TimeoutError",
  "APIConnectionTimeoutError",
]);
const MAX_CAUSE_DEPTH = 5;

export function retryAfterSecondsFromHeader(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  const seconds = Number(value.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.min(Math.ceil(seconds), MAX_RETRY_AFTER_SECONDS);
}

const ABORT_ERROR_NAMES: ReadonlySet<string> = new Set([
  ...TIMEOUT_ERROR_NAMES,
  "AbortError",
  "APIUserAbortError",
]);

const CALL_NOT_SENT_ERROR_NAME = "ProviderCallNotSentError";

/** The call was cut by an abort or deadline before anything left the process. The signal's reason is
 *  the cause, so it still classifies as a timeout, but it is not a sent request (`isCallAbortError`). */
export class ProviderCallNotSentError extends Error {
  override readonly name = CALL_NOT_SENT_ERROR_NAME;
  constructor(cause: unknown) {
    super("The call was aborted before it was sent to the provider.", { cause });
  }
}

function causeChain(error: unknown): readonly unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    current = propertyOf(current, "cause");
  }
  return chain;
}

// Errors thrown by our own gates (budget, spend meter) before the request was built.
const notSentErrors = new WeakSet<object>();

/** Records that `error` stopped the call before anything left the process. Returns it for rethrowing. */
export function markCallNotSent(error: unknown): unknown {
  if (typeof error === "object" && error !== null) notSentErrors.add(error);
  return error;
}

export function isCallNotSentError(error: unknown): boolean {
  return causeChain(error).some(
    (entry) =>
      propertyOf(entry, "name") === CALL_NOT_SENT_ERROR_NAME ||
      (typeof entry === "object" && entry !== null && notSentErrors.has(entry)),
  );
}

function hasTimeoutName(error: unknown): boolean {
  const name = propertyOf(error, "name");
  return typeof name === "string" && TIMEOUT_ERROR_NAMES.has(name);
}

// Gateways such as OpenRouter answer 200 with an error envelope; its numeric code is the real status.
function numericProviderErrorCode(error: unknown): number | undefined {
  const code = propertyOf(error, "providerErrorCode");
  if (typeof code === "number") return Number.isFinite(code) ? code : undefined;
  if (typeof code === "string" && /^\d{3}$/.test(code.trim())) return Number(code.trim());
  return undefined;
}

function httpStatusOf(error: unknown): number | undefined {
  const status = propertyOf(error, "httpStatus") ?? propertyOf(error, "status");
  if (typeof status === "number") return status;
  return numericProviderErrorCode(error);
}

function retryAfterOf(error: unknown): number | undefined {
  const explicit = propertyOf(error, "retryAfterSeconds");
  if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) {
    return Math.min(Math.ceil(explicit), MAX_RETRY_AFTER_SECONDS);
  }
  const headers = propertyOf(error, "headers");
  if (headers instanceof Headers) return retryAfterSecondsFromHeader(headers.get("retry-after"));
  if (isPlainObject(headers)) {
    const raw = headers["retry-after"];
    return typeof raw === "string" ? retryAfterSecondsFromHeader(raw) : undefined;
  }
  return undefined;
}

/**
 * The call was cut by an abort signal or a deadline, so the request had already left: the provider
 * may keep generating and bill it. Unlike a refusal before sending (egress block, connect error).
 */
export function isCallAbortError(error: unknown): boolean {
  if (isCallNotSentError(error)) return false;
  const names = causeChain(error).map((entry) => propertyOf(entry, "name"));
  return names.some((name) => typeof name === "string" && ABORT_ERROR_NAMES.has(name));
}

export function classifyProviderFailure(error: unknown): ProviderFailure {
  const chain = causeChain(error);
  if (chain.some(hasTimeoutName)) return { failureClass: "timeout" };
  for (const entry of chain) {
    const status = httpStatusOf(entry);
    if (status === 408) return { failureClass: "timeout" };
    if (status === 429) {
      const retryAfterSeconds = retryAfterOf(entry);
      return {
        failureClass: "rate_limited",
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      };
    }
    if (status !== undefined && status >= 500) return { failureClass: "unavailable" };
  }
  return { failureClass: "failed" };
}
