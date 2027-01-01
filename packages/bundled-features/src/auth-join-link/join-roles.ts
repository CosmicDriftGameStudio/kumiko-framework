import { assignableAppRolesOf, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { checkAssignableInviteRole, type InviteRolePolicy } from "../auth-email-password/index.ts";
import { DEFAULT_INVITE_ROLE_OPTIONS } from "../tenant/index.ts";
import { isAdministratorRole } from "./join-link.ts";

// A link anyone can forward must never hand out an administrator role.
export function joinRoles(
  opts: InviteRolePolicy,
  actorRoles: readonly string[],
  ctx: HandlerContext,
): readonly string[] {
  const candidates = new Set([
    ...DEFAULT_INVITE_ROLE_OPTIONS,
    ...assignableAppRolesOf(ctx.registry).keys(),
    ...(opts.additionalAssignableRoles ?? []),
  ]);
  return [...candidates].filter(
    (role) =>
      !isAdministratorRole(role) &&
      checkAssignableInviteRole(opts, actorRoles, role, ctx) === undefined,
  );
}
