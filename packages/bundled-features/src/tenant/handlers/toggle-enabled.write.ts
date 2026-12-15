import {
  createEventStoreExecutor,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type HandlerContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { revokeMemberAccessTokens, revokeMemberSessions } from "../member-revocation.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { refuseProtectedTenant } from "../protected-tenants.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";

const crud = createEventStoreExecutor(tenantTable, tenantEntity, { entityName: "tenant" });

// Login and tenant switch already skip a disabled tenant, but sessions and access tokens minted before stay live
// until revoked; the per-member path also closes their SSE streams. A login that commits in the same moment can
// still slip through, as with remove-member; disabling again repeats the revocation and catches it.
async function revokeAccessOfTenantMembers(
  ctx: HandlerContext,
  db: TenantDb,
  tenantId: string,
): Promise<WriteFailure | undefined> {
  const memberships = await selectMany<{ userId: string }>(db, tenantMembershipsTable, {
    tenantId,
  });
  for (const userId of new Set(memberships.map((membership) => membership.userId))) {
    const sessionFailure = await revokeMemberSessions(ctx, tenantId, userId);
    if (sessionFailure !== undefined) return sessionFailure;
    const tokenFailure = await revokeMemberAccessTokens(ctx, tenantId, userId);
    if (tokenFailure !== undefined) return tokenFailure;
  }
  return undefined;
}

// Admin flip: last-writer-wins is fine. SystemAdmin is the only caller and
// there's no meaningful concurrent-edit race on this single boolean.
function createToggleTenantHandler(enable: boolean, protectedTenantIds: readonly TenantId[]) {
  const verbName = enable ? "enable" : "disable";
  return defineWriteHandler({
    name: verbName,
    schema: z.object({ id: z.uuid() }),
    access: { roles: ["SystemAdmin"] },
    systemScope: true,
    // Disabling locks every member out; enabling is its undo.
    ...(enable ? {} : { agent: { risk: "high" as const } }),
    description: enable
      ? "Re-enables a disabled tenant so its members can sign in and switch to it again; this is the undo for tenant:write:disable. Members sign in again; access tokens revoked by the disable stay revoked."
      : "Marks a tenant disabled and immediately signs every member out of it and revokes the tenant's access tokens; members can no longer sign in to it or switch to it, while all of its data stays in place. Calling it again on a disabled tenant repeats the revocation, which also catches a login that happened in the very moment of the first call. Meant as an emergency stop for abuse, not for ending a trial or a subscription.",
    handler: async (event, ctx) => {
      const refused = refuseProtectedTenant(protectedTenantIds, event.payload.id);
      if (refused !== null) return refused;
      const { systemDb } = ctx;
      const db = systemDb.acknowledgeCrossTenant(
        "SystemAdmin enables/disables tenants platform-wide",
      );
      if (!enable) {
        const revokeFailure = await revokeAccessOfTenantMembers(ctx, db, event.payload.id);
        if (revokeFailure !== undefined) return revokeFailure;
      }
      return crud.update({ id: event.payload.id, changes: { isEnabled: enable } }, event.user, db, {
        skipOptimisticLock: true,
      });
    },
  });
}

export const enableWrite = createToggleTenantHandler(true, []);

export function createDisableWrite(protectedTenantIds: readonly TenantId[]) {
  return createToggleTenantHandler(false, protectedTenantIds);
}

export const disableWrite = createDisableWrite([]);
