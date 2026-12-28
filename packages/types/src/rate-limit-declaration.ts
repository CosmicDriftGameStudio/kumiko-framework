import { isOneOf, propertyOf } from "./type-guards.ts";

// Per-handler rate limit. Bucket key derived from `per`:
//   "user"            → userId
//   "tenant"          → tenantId
//   "ip"              → request IP
//   "user+handler"    → userId + handlerName
//   "tenant+handler"  → tenantId + handlerName
//   "ip+handler"      → IP + handlerName (anonymous endpoints)
// `cost` is the tokens this handler-call deducts. Default 1 — bump for
// expensive operations (bulk export, bulk import).
export const RATE_LIMIT_PERS = [
  "user",
  "tenant",
  "ip",
  "user+handler",
  "tenant+handler",
  "ip+handler",
] as const;

export type RateLimitPer = (typeof RATE_LIMIT_PERS)[number];

// What a bucket does when the counter store is unreachable. "allow" is for query handlers only;
// a per-process window then stands in for the shared counter.
export const RATE_LIMIT_WHEN_UNAVAILABLE = ["reject", "allow"] as const;

export type RateLimitWhenUnavailable = (typeof RATE_LIMIT_WHEN_UNAVAILABLE)[number];

export type RateLimitOption = {
  readonly per: RateLimitPer;
  readonly limit: number;
  readonly windowSeconds: number;
  readonly cost?: number;
  /** Default "reject" (503). With several buckets all of them must say "allow". */
  readonly whenUnavailable?: RateLimitWhenUnavailable;
};

// Bucket keyed by a string field of the parsed write payload (e.g. the
// recipient address of a mail-triggering handler). The value is normalized
// (trim + lowercase, plus `normalize` below) and HMAC-hashed into the key, so
// Redis never holds it in plaintext. The key is scoped to the caller's tenant.
export type RateLimitPayloadBucket = { readonly payloadField: string };

// "email": also strips a `+tag` suffix from the local part, so plus-addressed
// variants of one mailbox (`a+1@x`, `a+2@x`) share a bucket.
export type PayloadBucketNormalization = "email";

// "ip": the bucket is counted per (caller IP, payload value) instead of per payload value alone,
// so one caller cannot exhaust the budget of a value for everybody else. Without a client IP
// (non-HTTP entry) the bucket is skipped.
export type PayloadRateLimitScope = "ip";

// Extra limit that only complements `rateLimit` (never replaces the IP
// bucket of an anonymous handler). Enforced after schema validation,
// before the handler runs.
export type PayloadRateLimitOption = {
  readonly per: RateLimitPayloadBucket;
  readonly scope?: PayloadRateLimitScope;
  readonly limit: number;
  readonly windowSeconds: number;
  readonly cost?: number;
  readonly normalize?: PayloadBucketNormalization;
};

export function isRateLimitOption(value: unknown): value is RateLimitOption {
  const cost = propertyOf(value, "cost");
  const whenUnavailable = propertyOf(value, "whenUnavailable");
  return (
    isOneOf(RATE_LIMIT_PERS, propertyOf(value, "per")) &&
    typeof propertyOf(value, "limit") === "number" &&
    typeof propertyOf(value, "windowSeconds") === "number" &&
    (cost === undefined || typeof cost === "number") &&
    (whenUnavailable === undefined || isOneOf(RATE_LIMIT_WHEN_UNAVAILABLE, whenUnavailable))
  );
}

// Several buckets on one handler: each bucket applies on its own, and a rejected request charges none of them.
export type RateLimitOptions = readonly [RateLimitOption, ...RateLimitOption[]];

export type RateLimitDisabled = { readonly disabled: true; readonly reason: string };
export type RateLimitDeclaration = RateLimitOption | RateLimitOptions | RateLimitDisabled;

export function declaredRateLimitOptions(
  declaration: RateLimitDeclaration | undefined,
): readonly RateLimitOption[] {
  if (declaration === undefined || isRateLimitDisabled(declaration)) return [];
  return isRateLimitOptionList(declaration) ? declaration : [declaration];
}

function isRateLimitOptionList(
  declaration: RateLimitOption | RateLimitOptions,
): declaration is RateLimitOptions {
  return Array.isArray(declaration);
}

export function isRateLimitDisabled(v: RateLimitDeclaration | undefined): v is RateLimitDisabled {
  return v !== undefined && !Array.isArray(v) && "disabled" in v && v.disabled === true;
}
