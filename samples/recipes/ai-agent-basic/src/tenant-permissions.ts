// Tenant-wide agent permissions, seeded once per tenant instead of waiting
// for a user to answer the first "may I?" prompt.
//
// Resolution order: `never` beats everything, a tenant rule outranks a user
// rule, and the default without any rule is `ask`. So a tenant `never` is a
// hard guardrail no user of that tenant can dial back, while a tenant `ask`
// pins the default in place explicitly.

import { type PermissionRule, SET_PERMISSION_QN } from "@cosmicdrift/kumiko-ai-agent";
import { TICKET_CLOSE_QN, TICKET_PURGE_QN } from "./constants.ts";

export const SERVICE_DESK_AGENT_PERMISSIONS: readonly PermissionRule[] = [
  { handlerQn: TICKET_CLOSE_QN, scope: "tenant", decision: "ask" },
  { handlerQn: TICKET_PURGE_QN, scope: "tenant", decision: "never" },
];

/**
 * `set-permission` validates every handlerQn against the CALLER's own
 * role-filtered manifest, so `write` must dispatch as a tenant admin who
 * can actually reach both handlers.
 */
export async function seedTenantAgentPermissions(
  write: (qn: string, payload: PermissionRule) => Promise<unknown>,
): Promise<void> {
  for (const rule of SERVICE_DESK_AGENT_PERMISSIONS) {
    await write(SET_PERMISSION_QN, rule);
  }
}
