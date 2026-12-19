import type { FeatureDefinition } from "../types/index.ts";
import { checkRoleListAccess } from "./ownership.ts";

export function validateNotificationRecipientRoles(
  feature: FeatureDefinition,
  knownRoles: ReadonlySet<string> | undefined,
): void {
  for (const [name, notification] of Object.entries(feature.notifications)) {
    const roles = notification.catalog?.recipientRoles;
    // skip: without recipientRoles every member sees the switch
    if (roles === undefined) continue;
    checkRoleListAccess(roles, knownRoles, `notification "${name}" recipientRoles`, feature.name);
  }
}
