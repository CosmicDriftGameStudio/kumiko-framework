import type { MspCrossTenantGrant } from "@cosmicdrift/kumiko-types/projection";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../db/row-level-security-scope.ts";
import type { AppContext, TenantId } from "../engine/types/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import {
  createEscapeHatchReporter,
  createEscapeHatchReportWindow,
  UNATTRIBUTED_ACTOR,
} from "../observability/escape-hatch-report.ts";

export function resolveCrossTenantTarget(grant: MspCrossTenantGrant): TenantId {
  return typeof grant.targetTenant === "function" ? grant.targetTenant() : grant.targetTenant;
}

// Runs an apply in the tenant scope of the grant's target tenant, so RLS keeps every written row there.
export function runInCrossTenantTarget<T>(grant: MspCrossTenantGrant, fn: () => T): T {
  return runInRowLevelSecurityScope(
    tenantRowLevelSecurityScope(resolveCrossTenantTarget(grant)),
    fn,
  );
}

// Live delivery only: each event of another tenant counts in the escape-hatch metric, the audit
// event "cross-tenant-read" is written once per reporting window.
export function createCrossTenantApplyReporter(
  mspName: string,
  grant: MspCrossTenantGrant,
  context: Pick<AppContext, "meter" | "log" | "_escapeHatchAuditSink">,
): (eventTenantId: TenantId) => void {
  const window = createEscapeHatchReportWindow();
  const log = context.log ?? createFallbackLogger("msp-cross-tenant");
  return (eventTenantId) => {
    const target = resolveCrossTenantTarget(grant);
    // skip: the target tenant's own events are no foreign read
    if (eventTenantId === target) return;
    createEscapeHatchReporter({
      handler: mspName,
      tenantId: target,
      actor: UNATTRIBUTED_ACTOR,
      sink: context._escapeHatchAuditSink,
      log,
      window,
      ...(context.meter && { meter: context.meter }),
    })("cross-tenant-read", grant.reason);
  };
}
