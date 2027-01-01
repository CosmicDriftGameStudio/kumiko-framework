import { assignableAppRolesOf, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  AUTH_EMAIL_PASSWORD_FEATURE,
  checkAssignableInviteRole,
  type InviteRolePolicy,
  inviteRolePolicyOf,
} from "../auth-email-password/index.ts";
import { DEFAULT_INVITE_ROLE_OPTIONS } from "../tenant/index.ts";
import { isAdministratorRole } from "./join-link.ts";

export function joinInviteRolePolicy(ctx: HandlerContext): InviteRolePolicy {
  const policy = inviteRolePolicyOf(ctx.registry.features.get(AUTH_EMAIL_PASSWORD_FEATURE));
  // The boot check refuses an app without `invite`; without its rules no role may pass.
  if (!policy) throw new InternalError({ message: "auth-join-link needs the invite option" });
  return policy;
}

// A link anyone can forward must never hand out an administrator role.
export function joinRoles(actorRoles: readonly string[], ctx: HandlerContext): readonly string[] {
  const policy = joinInviteRolePolicy(ctx);
  const candidates = new Set([
    ...DEFAULT_INVITE_ROLE_OPTIONS,
    ...assignableAppRolesOf(ctx.registry).keys(),
    ...(policy.additionalAssignableRoles ?? []),
  ]);
  return [...candidates].filter(
    (role) =>
      !isAdministratorRole(role) &&
      checkAssignableInviteRole(policy, actorRoles, role, ctx) === undefined,
  );
}
