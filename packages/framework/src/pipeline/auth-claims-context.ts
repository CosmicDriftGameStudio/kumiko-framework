import type { AuthClaimsContext } from "@cosmicdrift/kumiko-types/handlers";
import type { DbTx } from "../db/connection.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { createEscapeHatchReporter } from "../observability/escape-hatch-report.ts";
import { resolveAuthClaims } from "./auth-claims-resolver.ts";
import { configAccessorFactoryOf } from "./config-accessor-factory.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { resolveDbSource } from "./dispatch-context-helpers.ts";
import { executeQuery } from "./dispatch-query.ts";
import { createGatedIdentitySwitch } from "./system-identity-switch.ts";
import { rootWriteOrigin } from "./write-origin.ts";

const CLAIMS_HOOK = "r.authClaims hook";

/** What the r.authClaims hooks of all features say about this user, read through `tx` when one is open. */
export function resolveAuthClaimsFn(
  ctx: DispatchContext,
  user: SessionUser,
  tx?: DbTx,
  strict?: boolean,
): Promise<Record<string, unknown>> {
  return runInSystemRowLevelSecurityScope(
    "auth claims resolution reads memberships before a tenant is known",
    () =>
      resolveAuthClaims({
        user,
        hooks: ctx.registry.getAuthClaimsHooks(),
        contextFactory: (claimsUser, hookTx) => buildAuthClaimsContext(ctx, claimsUser, hookTx),
        tx,
        strict: strict === true,
        log: ctx.appContext.log,
      }),
  );
}

// The hooks only read, stay inside the user's tenant and cannot query as anyone else.
function buildAuthClaimsContext(
  ctx: DispatchContext,
  user: SessionUser,
  tx: DbTx | undefined,
): AuthClaimsContext {
  const { appContext, registry } = ctx;
  const dbSource = resolveDbSource(ctx, tx);
  if (!dbSource) {
    throw new InternalError({
      message: "dispatcher.resolveAuthClaims requires a database connection — none is configured.",
    });
  }
  const db = createTenantDb({
    db: dbSource,
    tenantId: user.tenantId,
    mode: "tenant",
    tracer: appContext.tracer,
    meter: appContext.meter,
    grants: {
      report: createEscapeHatchReporter({
        handler: CLAIMS_HOOK,
        tenantId: user.tenantId,
        actor: user.id,
        sink: appContext._escapeHatchAuditSink,
        log: appContext.log ?? createFallbackLogger("dispatcher"),
        window: ctx.escapeHatchReportWindow,
      }),
      projectionRegistry: registry,
    },
  });
  const config = configAccessorFactoryOf(appContext)?.({
    user: { id: user.id, tenantId: user.tenantId },
    db,
    secrets: appContext.secrets,
  });
  const { queryAs } = createGatedIdentitySwitch(CLAIMS_HOOK, user, false, {
    queryAs: (asUser, query, payload) =>
      executeQuery(ctx, query, payload, asUser, rootWriteOrigin(registry, query, asUser), tx),
    writeAs: async () => {
      throw new InternalError({
        message: "r.authClaims hook context has no writeAs — auth-claims hooks are read-only.",
      });
    },
  });
  return { db, queryAs, ...(config && { config }) };
}
