// Boot checks on handler rate limits, including payload buckets.

import {
  type AccessRule,
  declaredRateLimitOptions,
  isRateLimitDisabled,
  type RateLimitPer,
} from "@cosmicdrift/kumiko-types/handlers";
import { ZodObject } from "zod";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { HANDLER_ACCESS_RULES } from "./entity-handler-access-rules.ts";
import { allowsAnonymous, type HandlerRef, handlerPlace } from "./entity-handler-ref.ts";

type DeclaredRateLimit = FeatureDefinition["writeHandlers"][string]["rateLimit"];

export const IP_SCOPED_RATE_LIMIT_PER: readonly RateLimitPer[] = ["ip", "ip+handler"];
export const IP_BUCKETED_RATE_LIMIT_PER: ReadonlySet<string> = new Set(IP_SCOPED_RATE_LIMIT_PER);

// Rate-limit modes that bucket per user.id. Anonymous endpoints would put
// every unauthenticated caller into a single shared bucket (id="anonymous"),
// turning the rate-limit into a global tap any caller can drain. Boot-fail
// before the misconfiguration ships.
const USER_BUCKETED_RATE_LIMIT_PER: ReadonlySet<string> = new Set(["user", "user+handler"]);

export function hasIpBucket(rateLimit: DeclaredRateLimit): boolean {
  return declaredRateLimitOptions(rateLimit).some(({ per }) => IP_BUCKETED_RATE_LIMIT_PER.has(per));
}

export function validateRateLimitBucketList(ref: HandlerRef, rateLimit: DeclaredRateLimit): void {
  // skip: a single option or a disabled declaration has no bucket list to check
  if (!Array.isArray(rateLimit)) return;
  const where = handlerPlace(ref);
  if (rateLimit.length === 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.bucketListEmpty, {
      message: `${where} declares rateLimit as an empty array — declare at least one bucket or drop the option.`,
    });
  }
  const seen = new Set<RateLimitPer>();
  for (const { per } of rateLimit) {
    if (seen.has(per)) {
      throw bootRuleError(HANDLER_ACCESS_RULES.bucketPerDuplicate, {
        message:
          `${where} declares rateLimit with per "${per}" more than once — both entries would share one ` +
          `Redis bucket with conflicting limits. Keep one entry per "per".`,
      });
    }
    seen.add(per);
  }
}

export function validateAnonymousRateLimit(
  ref: HandlerRef,
  access: AccessRule,
  rateLimit: DeclaredRateLimit,
): void {
  // skip: openToAll rejects anonymous and role lists without it have no shared user bucket
  if (!allowsAnonymous(access)) return;
  // skip: disabled declarations carry no `.per` to bucket on
  if (isRateLimitDisabled(rateLimit)) return;
  const options = declaredRateLimitOptions(rateLimit);
  if (options.length === 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.anonymousWithoutRateLimit, {
      message:
        `${handlerPlace(ref)} allows anonymous callers but declares no ` +
        `rateLimit — an anonymous, internet-facing endpoint needs an upper bound. Set rateLimit: ` +
        `{ per: "ip", limit: ..., windowSeconds: ... }, or the documented exception ` +
        `rateLimit: { disabled: true, reason: "..." }.`,
    });
  }
  for (const { per } of options) {
    // skip: this bucket is keyed on something safe (ip / tenant)
    if (!USER_BUCKETED_RATE_LIMIT_PER.has(per)) continue;
    throw bootRuleError(HANDLER_ACCESS_RULES.anonymousUserBucket, {
      message:
        `${handlerPlace(ref)} allows anonymous callers but uses ` +
        `rateLimit.per="${per}" — every anonymous request shares user.id="anonymous", ` +
        `so this bucket would be a single global tap any caller could drain. ` +
        `Use rateLimit.per="ip" or "ip+handler" for anonymous endpoints.`,
    });
  }
}

export function validateRateLimitDisabledReason(
  ref: HandlerRef,
  rateLimit: DeclaredRateLimit,
): void {
  // skip: rate limit isn't disabled, so no reason is required
  if (!isRateLimitDisabled(rateLimit)) return;
  if (rateLimit.reason.trim().length === 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.disabledWithoutReason, {
      message:
        `${handlerPlace(ref)} declares rateLimit: { disabled: true } ` +
        `without a reason. Provide { disabled: true, reason: "..." } explaining why this handler must not ` +
        `be rate-limited.`,
    });
  }
}

export function validateRateLimitWhenUnavailable(
  ref: HandlerRef,
  rateLimit: DeclaredRateLimit,
): void {
  // skip: queries only read, so letting them through without the shared counter is allowed
  if (ref.kind === "query") return;
  const options = declaredRateLimitOptions(rateLimit);
  if (!options.some(({ whenUnavailable }) => whenUnavailable === "allow")) return;
  throw bootRuleError(HANDLER_ACCESS_RULES.allowWhenUnavailableOutsideQuery, {
    message:
      `${handlerPlace(ref)} declares rateLimit.whenUnavailable: "allow" — only query handlers may ` +
      `run without the shared counter. Drop the option.`,
  });
}

export function validateRateLimitCost(
  ref: HandlerRef,
  handler: FeatureDefinition["writeHandlers"][string],
): void {
  // skip: no payload-derived cost declared
  if (!handler.rateLimitCost) return;
  if (handler.rateLimit === undefined || isRateLimitDisabled(handler.rateLimit)) {
    throw bootRuleError(HANDLER_ACCESS_RULES.costWithoutRateLimit, {
      message:
        `${handlerPlace(ref)} declares rateLimitCost without an active rateLimit — ` +
        `the cost is booked on the rateLimit buckets, so declare rateLimit or drop rateLimitCost.`,
    });
  }
  if (allowsAnonymous(handler.access) || hasIpBucket(handler.rateLimit)) {
    throw bootRuleError(HANDLER_ACCESS_RULES.costOnAnonymousHandler, {
      message:
        `${handlerPlace(ref)} declares rateLimitCost on an anonymous or ip-limited handler — ` +
        `rateLimitCost books after the parse, so such a handler would lose its pre-parse protection against junk floods. ` +
        `Bulk handlers are authenticated: use a user/tenant bucket and drop "anonymous", or drop rateLimitCost.`,
    });
  }
}

type PayloadBucketHandler = Pick<
  FeatureDefinition["writeHandlers"][string],
  "schema" | "access" | "rateLimit" | "additionalRateLimits"
>;

// Payload buckets only complement the per-IP bucket: an anonymous caller
// who rotates IPs is what they exist for, and without the IP bucket a single
// IP could still burn through unlimited distinct addresses.
export function validateAdditionalRateLimits(ref: HandlerRef, handler: PayloadBucketHandler): void {
  const { additionalRateLimits } = handler;
  // skip: handler declares no payload buckets
  if (additionalRateLimits === undefined) return;
  const where = `${handlerPlace(ref)} declares additionalRateLimits`;
  if (additionalRateLimits.length === 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.additionalBucketsEmpty, {
      message: `${where} as an empty array — declare at least one bucket or drop the option.`,
    });
  }
  if (allowsAnonymous(handler.access) && !hasIpBucket(handler.rateLimit)) {
    throw bootRuleError(HANDLER_ACCESS_RULES.additionalWithoutIpBucket, {
      message:
        `${where} and allows anonymous callers, but has no ip-keyed rateLimit ` +
        `(per: "ip" or "ip+handler", not disabled). Payload buckets only complement the IP bucket. Set rateLimit: { per: "ip", ... } on the handler.`,
    });
  }
  const shape = handler.schema instanceof ZodObject ? handler.schema.shape : undefined;
  const seenBuckets = new Set<string>();
  for (const entry of additionalRateLimits) {
    validatePayloadBucket(where, shape, entry);
    const field = entry.per.payloadField;
    // Two entries on one field and scope hash the same value into the same Redis key, so
    // enforceAll would deduct only one of the costs. The same field with and without scope
    // lands in different keys.
    const bucketId = `${entry.scope ?? "value"}:${field}`;
    if (seenBuckets.has(bucketId)) {
      throw bootRuleError(HANDLER_ACCESS_RULES.additionalPayloadFieldDuplicate, {
        message:
          `${where} with payloadField "${field}"${entry.scope ? ` and scope "${entry.scope}"` : ""} ` +
          `more than once — both entries would share one Redis bucket per value. ` +
          `Keep one entry per payloadField and scope.`,
      });
    }
    seenBuckets.add(bucketId);
  }
}

function validatePayloadBucket(
  where: string,
  shape: Record<string, unknown> | undefined,
  entry: NonNullable<PayloadBucketHandler["additionalRateLimits"]>[number],
): void {
  const field = entry.per.payloadField;
  if (shape === undefined || !Object.hasOwn(shape, field)) {
    throw bootRuleError(HANDLER_ACCESS_RULES.payloadFieldUnknown, {
      message:
        `${where} with payloadField "${field}", which is not a field of the handler's schema ` +
        `(the schema must be a Zod object containing it).`,
    });
  }
  if (!Number.isInteger(entry.limit) || entry.limit <= 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.payloadLimitInvalid, {
      message: `${where} for "${field}" with limit ${entry.limit} — must be a positive integer.`,
    });
  }
  if (!Number.isInteger(entry.windowSeconds) || entry.windowSeconds <= 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.payloadWindowInvalid, {
      message: `${where} for "${field}" with windowSeconds ${entry.windowSeconds} — must be a positive integer.`,
    });
  }
}
