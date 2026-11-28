import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import type { CrossTenantReads } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { isSystemAdminActor } from "./is-admin-actor.ts";

export const MEMBER_OF_OTHER_TENANTS = "member_of_other_tenants" as const;

// Account deletion is user-wide, so an admin cannot start it for someone who also belongs to
// another tenant; removing the member from the tenant is the admin's lever instead. Only an
// actor who may see the target's memberships gets this answer: a tenant admin whose own tenant
// the target is not in falls through to the reach check, which denies without revealing others.
export async function denyIfMemberOfOtherTenants(
  reads: CrossTenantReads,
  actor: SessionUser,
  targetUserId: string,
): Promise<WriteFailure | undefined> {
  const memberships = await reads.selectMany<{ tenantId: string }>(tenantMembershipsTable, {
    userId: targetUserId,
  });
  const tenantIds = new Set(memberships.map((m) => m.tenantId));
  const mayInspectMemberships = isSystemAdminActor(actor) || tenantIds.has(actor.tenantId);
  if (!mayInspectMemberships || tenantIds.size < 2) return undefined;

  return writeFailure(
    new UnprocessableError(MEMBER_OF_OTHER_TENANTS, {
      i18nKey: "userDataRights.members.errors.memberOfOtherTenants",
    }),
  );
}
