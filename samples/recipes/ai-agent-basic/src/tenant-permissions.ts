// Tenant-wide agent permissions, seeded once per tenant instead of waiting
// for a user to answer the first "may I?" prompt.
//
// The strictest matching rule wins (never, ask, always), and without a rule the
// answer is `ask`. So no user can relax a tenant's `never` or `ask`.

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
