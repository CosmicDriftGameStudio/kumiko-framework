import type {
  PayloadRateLimitOption,
  RateLimitDeclaration,
  RateLimitOption,
} from "@cosmicdrift/kumiko-types/handlers";
import { declaredRateLimitOptions, isRateLimitDisabled } from "@cosmicdrift/kumiko-types/handlers";
import type {
  RateLimitBucketRequest,
  RateLimitResolver,
} from "@cosmicdrift/kumiko-types/rate-limit-types";
import { requestContext } from "../api/request-context.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { RateLimitUnavailableError } from "../errors/classes.ts";
import { InternalError, RateLimitError } from "../errors/index.ts";
import {
  buildBucketKey,
  buildPayloadBucketKey,
  digestOfCallerIp,
  normalizePayloadBucketValue,
} from "../rate-limit/index.ts";
import { isPlainObject } from "../utils/is-plain-object.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { isSystemIdentity } from "./system-identity-switch.ts";

// Per handler and not per tenant, so one busy handler cannot use up the quota of all the others.
const DEFAULT_SYSTEM_SCOPE_RATE_LIMIT: RateLimitOption = {
  per: "tenant+handler",
  limit: 600,
  windowSeconds: 60,
};

type RateLimitedCall = {
  readonly handlerName: string;
  readonly user: SessionUser;
  readonly rateLimit: RateLimitDeclaration | undefined;
  readonly isSystemScope: boolean;
  /** Replaces the declared cost, e.g. one token per payload element. */
  readonly cost?: number;
};

type PayloadLimitedCall = {
  readonly handlerName: string;
  readonly user: SessionUser;
  readonly limits: readonly PayloadRateLimitOption[] | undefined;
  readonly payload: unknown;
};

type DueBucket = { readonly request: RateLimitBucketRequest; readonly chargedKey: string };

/** Charges the buckets a handler declares, before the access check. */
export async function enforceRateLimit(ctx: DispatchContext, call: RateLimitedCall): Promise<void> {
  // skip: the handler opted out with rateLimit: { disabled: true }
  if (isRateLimitDisabled(call.rateLimit)) return;
  const resolver = ctx.appContext.rateLimit;
  const due = dueBuckets(call, effectiveLimits(call, resolver));
  // skip: no limit applies, or the entry dispatch already paid for all of them
  if (due.length === 0) return;
  if (!resolver) {
    throw new InternalError({
      message: `Handler "${call.handlerName}" declares rateLimit but no RateLimitResolver is configured. Load the rate-limiting feature or remove the option.`,
    });
  }
  await chargeBuckets(
    resolver,
    due.map(({ request }) => request),
  );
  // Marked only after the charge went through: a refused call must not open the door for a nested one.
  const charged = requestContext.get()?.chargedRateLimitBuckets;
  for (const { chargedKey } of due) charged?.add(chargedKey);
}

function effectiveLimits(
  { rateLimit, isSystemScope, user }: RateLimitedCall,
  resolver: RateLimitResolver | undefined,
): readonly RateLimitOption[] {
  const declared = declaredRateLimitOptions(rateLimit);
  if (declared.length > 0) return declared;
  // The default guards tenant traffic: not jobs and replays (SYSTEM), not the steps of a login,
  // and not an app that never loaded rate limiting.
  const defaultApplies =
    isSystemScope &&
    resolver !== undefined &&
    requestContext.get()?.authStep !== true &&
    !isSystemIdentity(user);
  return defaultApplies ? [DEFAULT_SYSTEM_SCOPE_RATE_LIMIT] : [];
}

function dueBuckets(
  { handlerName, user, cost: costOverride }: RateLimitedCall,
  limits: readonly RateLimitOption[],
): readonly DueBucket[] {
  const request = requestContext.get();
  return limits.flatMap(({ cost: declaredCost, ...limit }) => {
    const bucket = buildBucketKey(limit, { handlerName, user, ip: request?.ip });
    // An ip bucket without a client IP (jobs, projections) does not apply.
    if (bucket.kind === "skip") return [];
    const { limit: max, windowSeconds } = limit;
    const cost = costOverride ?? declaredCost;
    // Holds the limit too: a nested handler with a stricter one on the same bucket is still checked.
    const chargedKey = `${bucket.key}|${max}|${windowSeconds}|${cost}`;
    if (request?.chargedRateLimitBuckets?.has(chargedKey)) return [];
    const config = { limit: max, windowSeconds, cost };
    return [{ request: { bucket: bucket.key, config }, chargedKey }];
  });
}

/** Charges buckets keyed by a payload field, e.g. attempts per mail address. Runs on the validated payload. */
export async function enforcePayloadRateLimits(
  ctx: DispatchContext,
  { handlerName, user, limits, payload }: PayloadLimitedCall,
): Promise<void> {
  // skip: nothing declared, or a SYSTEM caller, which is not the traffic this guards against
  if (!limits || isSystemIdentity(user)) return;
  const refuse = (problem: string): never => {
    throw new InternalError({ message: `Handler "${handlerName}" ${problem}` });
  };
  const { rateLimit: resolver, _rateLimitPayloadDigest: digest } = ctx.appContext;
  if (!resolver || !digest) {
    return refuse(
      "declares additionalRateLimits but no RateLimitResolver/payload digest is configured.",
    );
  }
  if (!isPlainObject(payload)) {
    return refuse("declares additionalRateLimits but its payload is not an object.");
  }

  const ip = requestContext.get()?.ip;
  const requests = limits.flatMap(({ per, scope, limit, windowSeconds, cost, normalize }) => {
    const value = payload[per.payloadField];
    const hasNoBucket = value === undefined || (scope === "ip" && !ip);
    if (hasNoBucket) return [];
    if (typeof value !== "string") {
      return refuse(`additionalRateLimits payloadField "${per.payloadField}" is not a string.`);
    }
    const bucket = buildPayloadBucketKey(
      user.tenantId,
      handlerName,
      per.payloadField,
      digest(normalizePayloadBucketValue(value, normalize)),
      scope === "ip" && ip ? digestOfCallerIp(digest, ip) : undefined,
    );
    return [{ bucket, config: { limit, windowSeconds, cost } }];
  });
  await chargeBuckets(resolver, requests);
}

async function chargeBuckets(
  resolver: RateLimitResolver,
  requests: readonly RateLimitBucketRequest[],
): Promise<void> {
  const [first] = requests;
  // skip: no bucket to charge
  if (!first) return;
  try {
    // Several buckets go through one all-or-nothing call: a refusal by one never charges the others.
    await (requests.length === 1
      ? resolver.enforce(first.bucket, first.config)
      : resolver.enforceAll(requests));
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    // Counter store down: refuse with 503 instead of letting everything through.
    throw new RateLimitUnavailableError({
      cause: error instanceof Error ? error : new Error(String(error)),
    });
  }
}
