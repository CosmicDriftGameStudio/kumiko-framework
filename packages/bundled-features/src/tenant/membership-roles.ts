// A tenant membership must never carry a platform-global/reserved role.
// hasAccess checks session.roles flat, with no notion of where a role came
// from — so a membership role like "SystemAdmin" merges into the session at
// login/switch and unlocks the SystemAdmin-gated, cross-tenant handler
// surface. The seed path already keeps these roles global-only (users.roles);
// this validator makes every membership-role write path enforce the same
// invariant. Derived from the framework presets so it tracks access.privileged.

import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  canActorAssignRole,
  findForbiddenMembershipRole,
  findForbiddenRoleAssignment,
} from "@cosmicdrift/kumiko-framework/engine";
import { AccessDeniedError } from "@cosmicdrift/kumiko-framework/errors";

export { findForbiddenMembershipRole, findForbiddenRoleAssignment };

export function reservedMembershipRoleError(role: string): AccessDeniedError {
  return new AccessDeniedError({
    message: `role "${role}" is reserved and cannot be assigned to a tenant membership`,
    details: { reason: "reserved_membership_role", role },
  });
}

export function unassignableMembershipRoleError(role: string): AccessDeniedError {
  return new AccessDeniedError({
    message: `role "${role}" cannot be assigned by this inviter`,
    details: { reason: "unassignable_membership_role", role },
  });
}

export function assertAssignableMembershipRoles(roles: readonly string[]): void {
  const forbidden = findForbiddenMembershipRole(roles);
  if (forbidden !== undefined) throw reservedMembershipRoleError(forbidden);
}

const PLATFORM_ROLE_NAMES: ReadonlySet<string> = new Set<string>(Object.values(ROLES));

// The one rule for "may this actor act on that person": no global or membership role of the target
// may outrank the actor's own. Platform roles without a rank (DataProtectionOfficer) slip through the
// rank check, so they block unless the actor could assign them; unranked app roles stay allowed.
export function findRoleAboveActor(
  actorRoles: readonly string[],
  targetGlobalRoles: readonly string[],
  targetMembershipRoles: readonly string[],
): string | undefined {
  const targetRoles = [...targetGlobalRoles, ...targetMembershipRoles];
  return (
    findForbiddenRoleAssignment(actorRoles, [], targetRoles) ??
    targetRoles.find(
      (role) => PLATFORM_ROLE_NAMES.has(role) && !canActorAssignRole(actorRoles, role),
    )
  );
}
