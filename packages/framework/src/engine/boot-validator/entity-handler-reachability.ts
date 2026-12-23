// Who can reach a handler.

import { type AccessRule, declaredRateLimitOptions } from "@cosmicdrift/kumiko-types/handlers";
import { access as accessPresets } from "../config-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { HANDLER_ACCESS_RULES } from "./entity-handler-access-rules.ts";
import { IP_SCOPED_RATE_LIMIT_PER } from "./entity-handler-rate-limit.ts";
import { type HandlerRef, handlerPlace } from "./entity-handler-ref.ts";

type CallableHandler =
  FeatureDefinition["writeHandlers"][string] | FeatureDefinition["queryHandlers"][string];

// No session ever carries the role "all" — `roles: ["all"]` is unreachable dead config, not a wildcard.
export function validateNoAllRoleInHandlerAccess(ref: HandlerRef, access: AccessRule): void {
  // skip: openToAll has no roles list to check
  if (!("roles" in access)) return;
  // skip: no "all" in the roles list, nothing unreachable to report
  if (!accessPresets.all.some((role) => access.roles.includes(role))) return;
  throw bootRuleError(HANDLER_ACCESS_RULES.accessAllRole, {
    message:
      `${handlerPlace(ref)} declares access: { roles: ["all"] } — ` +
      `no session ever carries the role "all", so this handler is unreachable by any caller. ` +
      `Use access: { roles: ["anonymous"] } plus rateLimit: { per: "ip", ... } (or "ip+handler") ` +
      `for unauthenticated callers, or access: { openToAll: { reason: "..." } } for any signed-in user.`,
  });
}

export function validateTenantlessAnonymous(ref: HandlerRef, handler: CallableHandler): void {
  // skip: handler does not opt into tenantless anonymous calls
  if (!handler.tenantlessAnonymous) return;
  const where = `${handlerPlace(ref)} declares tenantlessAnonymous`;
  const { access } = handler;
  const isAnonymousOnly =
    "roles" in access && access.roles.length === 1 && access.roles[0] === "anonymous";
  if (!isAnonymousOnly) {
    throw bootRuleError(HANDLER_ACCESS_RULES.tenantlessAnonymousAccess, {
      message:
        `${where} but its access is not exactly { roles: ["anonymous"] } — a tenantless request ` +
        `carries no principal beyond the anonymous visitor. Set access to { roles: ["anonymous"] } or remove tenantlessAnonymous.`,
    });
  }
  const options = declaredRateLimitOptions(handler.rateLimit);
  if (options.length === 0) {
    throw bootRuleError(HANDLER_ACCESS_RULES.tenantlessAnonymousWithoutRateLimit, {
      message:
        `${where} without a rateLimit — a handler reachable on hosts that resolve no tenant ` +
        `needs a real upper bound (rateLimit: { per: "ip", ... }); { disabled: true } does not count.`,
    });
  }
  for (const { per } of options) {
    if (IP_SCOPED_RATE_LIMIT_PER.includes(per)) continue;
    throw bootRuleError(HANDLER_ACCESS_RULES.tenantlessAnonymousRateLimitPer, {
      message:
        `${where} with rateLimit.per "${per}" — every anonymous visitor shares the same ` +
        `tenant/user bucket, so one caller could exhaust it for all. Use ${IP_SCOPED_RATE_LIMIT_PER.map((allowed) => `"${allowed}"`).join(" or ")}.`,
    });
  }
}

export function validateDispatchOnly(ref: HandlerRef, handler: CallableHandler): void {
  if ("runsWhenFeatureOff" in handler && handler.runsWhenFeatureOff && !handler.dispatchOnly) {
    throw bootRuleError(HANDLER_ACCESS_RULES.runsWhenFeatureOffNeedsDispatchOnly, {
      message: `${handlerPlace(ref)} declares runsWhenFeatureOff without dispatchOnly — a handler that ignores the feature gate must not be reachable over HTTP. Add dispatchOnly: true or drop runsWhenFeatureOff.`,
    });
  }
  // skip: handler is reachable through the HTTP entry
  if (!handler.dispatchOnly) return;
  const where = `${handlerPlace(ref)} declares dispatchOnly`;
  if (handler.agent?.expose === true) {
    throw bootRuleError(HANDLER_ACCESS_RULES.dispatchOnlyAgentExposed, {
      message: `${where} and agent.expose: true — a dispatch-only handler is never an agent tool. Drop agent.expose or dispatchOnly.`,
    });
  }
  if ("tenantlessAnonymous" in handler && handler.tenantlessAnonymous) {
    throw bootRuleError(HANDLER_ACCESS_RULES.dispatchOnlyTenantless, {
      message: `${where} and tenantlessAnonymous — tenantlessAnonymous only matters for the HTTP entry dispatchOnly closes. Drop one of the two.`,
    });
  }
}
