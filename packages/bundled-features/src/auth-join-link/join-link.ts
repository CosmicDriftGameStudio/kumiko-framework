// The open invite link: one link per tenant, anyone holding it asks to join, an administrator
// lets them in through an ordinary invitation. Nothing here creates accounts or memberships.

import {
  buildEntityTable,
  createEventStoreExecutor,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createBooleanField,
  createEntity,
  createTextField,
  type SystemScopeHandlerContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { signToken, TokenPurpose } from "../shared/index.ts";

// The link itself is derived from this row, so the database holds no secret and the
// administrator screen can show the link again. Deleting the row disables the link.
export const joinLinkEntity = createEntity({
  name: "join-link",
  table: "read_join_links",
  fields: {
    role: createTextField({
      required: true,
      maxLength: 50,
      personal: false,
      reason: "technical_reference",
    }),
  },
  indexes: [{ unique: true, columns: ["tenantId"], name: "read_join_links_tenant_unique" }],
});

export const joinRequestEntity = createEntity({
  name: "join-request",
  table: "read_join_requests",
  keyDiesWithRow: true,
  retention: { keepFor: "30d", strategy: "hardDelete", reference: "createdAt" },
  fields: {
    name: createTextField({ required: true, maxLength: 120, personal: "self", find: "none" }),
    email: createTextField({ required: true, maxLength: 320, personal: "self", find: "exact" }),
    // Set on the one request a day that notifies the administrators while others are waiting.
    announces: createBooleanField(),
  },
  indexes: [
    {
      unique: true,
      columns: ["tenantId", "email"],
      name: "read_join_requests_tenant_email_unique",
    },
  ],
});

export const joinLinksTable = buildEntityTable(joinLinkEntity);
export const joinRequestsTable = buildEntityTable(joinRequestEntity);

export const joinLinkExecutor = createEventStoreExecutor(joinLinksTable, joinLinkEntity, {
  entityName: "join-link",
});
export const joinRequestExecutor = createEventStoreExecutor(joinRequestsTable, joinRequestEntity, {
  entityName: "join-request",
});

// signToken needs an expiry; the link ends when its row goes, never by time.
const LINK_TTL_MINUTES = 100 * 365 * 24 * 60;

export type JoinLinkRow = {
  readonly id: string;
  readonly version: number;
  readonly tenantId: TenantId;
  readonly role: string;
  readonly insertedAt: Temporal.Instant;
};

export function joinLinkToken(link: JoinLinkRow, secret: string): string {
  return signToken(
    `${link.tenantId}/${link.id}`,
    TokenPurpose.joinLink,
    LINK_TTL_MINUTES,
    secret,
    link.insertedAt,
  ).token;
}

export type JoinRequestRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly email: string;
  readonly announces: boolean;
  readonly insertedAt: Temporal.Instant;
};

export const READ_REASON = "auth:join-link";

export function isAdministratorRole(role: string): boolean {
  return [...access.admin, ...access.systemAdmin].some((admin) => admin === role);
}

// An administrator only ever works on the own tenant.
export const ownDb = (
  ctx: SystemScopeHandlerContext,
  user: { readonly tenantId: TenantId },
): TenantDb => ctx.systemDb.assertTenantMatch(user.tenantId);

export async function ownLink(db: TenantDb, tenantId: string): Promise<JoinLinkRow | undefined> {
  return db.fetchOne<JoinLinkRow>(joinLinksTable, { tenantId });
}
