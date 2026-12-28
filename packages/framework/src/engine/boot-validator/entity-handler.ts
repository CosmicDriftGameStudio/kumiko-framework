import type { FeatureDefinition } from "../types/index.ts";
import { validateAgentProposalEffect } from "./agent-effect.ts";
import { bootRuleError } from "./boot-rule.ts";
import { HANDLER_ACCESS_RULES } from "./entity-handler-access-rules.ts";
import {
  validateAdditionalRateLimits,
  validateAnonymousRateLimit,
  validateRateLimitBucketList,
  validateRateLimitCost,
  validateRateLimitDisabledReason,
  validateRateLimitWhenUnavailable,
} from "./entity-handler-rate-limit.ts";
import {
  validateDispatchOnly,
  validateNoAllRoleInHandlerAccess,
  validateTenantlessAnonymous,
} from "./entity-handler-reachability.ts";
import type { HandlerRef } from "./entity-handler-ref.ts";
import {
  validateBeforeTransactionWhenNested,
  validatePerCommandTransaction,
} from "./transaction-phases.ts";

// --- Handler access validation ---

// Order matters: access rules of all kinds first, then the write-only and query checks.
export function validateHandlerAccess(feature: FeatureDefinition): void {
  validateAccessRules(feature);
  validateWriteHandlers(feature);
  validateQueryHandlers(feature);
}

// Every handler must declare access. Missing access is treated as default-deny
// at runtime, but we fail at boot to turn an easy-to-miss security regression
// into a loud configuration error.
function validateAccessRules(feature: FeatureDefinition): void {
  const kinds = [
    { kind: "write" as const, label: "Write", handlers: feature.writeHandlers },
    { kind: "query" as const, label: "Query", handlers: feature.queryHandlers },
    { kind: "stream" as const, label: "Stream", handlers: feature.streamHandlers },
  ];
  for (const { kind, label, handlers } of kinds) {
    for (const [handlerName, handler] of Object.entries(handlers)) {
      if (!handler.access) {
        throw bootRuleError(HANDLER_ACCESS_RULES.accessMissing, {
          message:
            `${label} handler "${feature.name}:${kind}:${handlerName}" is missing an access rule. ` +
            `Set { roles: [...] } for role-based access, or { openToAll: { reason: "..." } } for any authenticated user.`,
        });
      }
      const ref: HandlerRef = { featureName: feature.name, kind, handlerName };
      validateNoAllRoleInHandlerAccess(ref, handler.access);
      validateRateLimitBucketList(ref, handler.rateLimit);
      validateAnonymousRateLimit(ref, handler.access, handler.rateLimit);
      validateRateLimitDisabledReason(ref, handler.rateLimit);
      validateRateLimitWhenUnavailable(ref, handler.rateLimit);
    }
  }
}

function validateWriteHandlers(feature: FeatureDefinition): void {
  for (const [handlerName, handler] of Object.entries(feature.writeHandlers)) {
    const ref: HandlerRef = { featureName: feature.name, kind: "write", handlerName };
    validateTenantlessAnonymous(ref, handler);
    validateDispatchOnly(ref, handler);
    validateAdditionalRateLimits(ref, handler);
    validateRateLimitCost(ref, handler);
    validatePerCommandTransaction(feature.name, handlerName, handler);
    validateBeforeTransactionWhenNested(feature.name, handlerName, handler);
    validateAgentProposalEffect(feature.name, "write", handlerName, handler.agent);
  }
}

function validateQueryHandlers(feature: FeatureDefinition): void {
  for (const [handlerName, handler] of Object.entries(feature.queryHandlers)) {
    const ref: HandlerRef = { featureName: feature.name, kind: "query", handlerName };
    validateTenantlessAnonymous(ref, handler);
    validateDispatchOnly(ref, handler);
    validateAdditionalRateLimits(ref, handler);
    validateAgentProposalEffect(feature.name, "query", handlerName, handler.agent);
  }
}
