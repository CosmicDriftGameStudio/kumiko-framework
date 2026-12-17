import type { ActiveMembership } from "../tenant/index.ts";

export const ACROSS_DECRYPT_CONTEXT = "channel-in-app:memberships";

// The across-memberships handlers replace inbox, unread count, mark one and mark all for an app that
// lets a person see the messages of all their administrations in one list (`acrossMemberships: true`).
// Every read and write is keyed by the caller's own userId and by tenants taken from their memberships.
export const ACROSS_CROSS_TENANT_REASON =
  "one person's inbox spans every tenant they are an active member of; the tenants come from their own memberships and every row is filtered by their own userId";

export type AcrossScope = {
  readonly memberships: readonly ActiveMembership[];
  readonly tenantIds: readonly string[];
};

export function scopeOf(memberships: readonly ActiveMembership[]): AcrossScope {
  return { memberships, tenantIds: memberships.map((membership) => membership.tenantId) };
}
