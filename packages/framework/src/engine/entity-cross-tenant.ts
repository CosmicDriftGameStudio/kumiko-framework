import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import { isAgentToolCallScope, isTokenBoundScope } from "../api/request-context-scopes.ts";
import { acknowledgeConventionCrossTenant, type TenantDb } from "../db/tenant-db.ts";
import { AccessDeniedError, FrameworkReasons } from "../errors/index.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_HANDLER_RULES } from "./boot-validator/definition-handlers-rules.ts";
import { assertReason } from "./escape-hatch-reason.ts";
import type { EntityHandlerOptions } from "./types/entity-handlers.ts";
import type { HandlerContext } from "./types/index.ts";

const SYSTEM_ADMIN_ROLE = "SystemAdmin";

// A handler with escapeHatch reads/writes rows of every tenant, so only an operator
// role may reach it — otherwise any tenant-level role holder could read or mutate foreign tenants.
function isSystemAdminOnly(access: AccessRule): boolean {
  return (
    "roles" in access &&
    access.roles.length > 0 &&
    access.roles.every((role) => role === SYSTEM_ADMIN_ROLE)
  );
}

export function assertEscapeHatchAccessIsSystemAdminOnly(
  name: string,
  kind: "write" | "query",
  access: AccessRule,
): void {
  if (!isSystemAdminOnly(access)) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.escapeHatchAccessNotSystemAdmin, {
      message: `"${name}": a ${kind} handler with escapeHatch reaches across every tenant, so its access must be SystemAdmin-only ({ roles: ["${SYSTEM_ADMIN_ROLE}"] }); got ${JSON.stringify(access)}.`,
    });
  }
}

export function resolveCrossTenantReason(
  name: string,
  options: EntityHandlerOptions,
  kind: "write" | "query",
): string | undefined {
  if (options.escapeHatch === undefined) return undefined;
  assertReason(`"${name}": escapeHatch`, options.escapeHatch.reason);
  assertEscapeHatchAccessIsSystemAdminOnly(name, kind, options.access);
  return options.escapeHatch.reason;
}

// The convention handler's own escapeHatch is a cross-tenant door that no handler-context gate sees
// (the generated def carries no escapeHatch field), so the caller kind is checked here.
function acknowledgeCrossTenantForCaller(
  ctxDb: HandlerContext["db"],
  reason: string,
  options?: { readonly deferReport?: boolean },
): TenantDb {
  if (isTokenBoundScope()) {
    throw new AccessDeniedError({
      message:
        "A token session never leaves its own tenant, so this cross-tenant handler is refused.",
      details: { reason: FrameworkReasons.tokenSessionTenantBound },
    });
  }
  if (isAgentToolCallScope()) {
    throw new AccessDeniedError({
      message:
        "An agent tool call never reaches across tenants, so this cross-tenant handler is refused.",
    });
  }
  return acknowledgeConventionCrossTenant(ctxDb, reason, options);
}

// Preference order:
//  1. ctx.systemDb: an r.systemScope() feature (tenant, config, secrets, ...) gets a
//     fail-closed ctx.db, and this generic layer has no per-call business reason to give
//     assertTenantMatch, so it acknowledges cross-tenant access on the feature's behalf.
//  2. crossTenantReason (escapeHatch): this ONE handler crosses tenants without making the
//     whole feature r.systemScope(), which would drop tenant isolation from every other
//     handler. The executor only filters by tenant when db.mode === "tenant"; who may call
//     the handler is still gated by `options.access`.
//  3. plain ctx.db, tenant-filtered.
export function conventionHandlerDb(
  ctx: HandlerContext,
  name: string,
  crossTenantReason: string | undefined,
  options?: { readonly deferReport?: boolean },
): TenantDb {
  if (ctx.systemDb) {
    return ctx.systemDb.acknowledgeCrossTenant(
      `entity convention handler for r.systemScope() feature (${name})`,
    );
  }
  return crossTenantReason !== undefined
    ? acknowledgeCrossTenantForCaller(ctx.db, crossTenantReason, options)
    : ctx.db;
}
