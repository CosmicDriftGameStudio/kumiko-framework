import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { InviteRolePolicy } from "../../auth-email-password/index.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import {
  type JoinRequestRow,
  joinLinkEntity,
  joinLinkToken,
  joinRequestEntity,
  joinRequestsTable,
  ownDb,
  ownLink,
  READ_REASON,
} from "../join-link.ts";
import { joinRoles } from "../join-roles.ts";

export type JoinLinkData = {
  readonly link: { readonly token: string; readonly role: string } | null;
  readonly roles: readonly string[];
  readonly requests: readonly {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly requestedAt: string;
  }[];
};

export function createJoinLinkQuery(opts: InviteRolePolicy, secret: string) {
  return defineQueryHandler({
    name: "join-link",
    schema: z.object({}),
    liveEntities: [joinLinkEntity.name, joinRequestEntity.name],
    access: { roles: access.admin },
    systemScope: true,
    agent: { expose: false },
    description: "Shows the tenant's open invite link and the requests waiting for a decision.",
    handler: async (query, ctx) => {
      const tenantId = query.user.tenantId;
      const db = ownDb(ctx, query.user);
      const link = await ownLink(db, tenantId);
      const rows = await db.selectMany<JoinRequestRow>(joinRequestsTable, { tenantId });
      const requests = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          name: await decryptStoredPii(row.name, "name", READ_REASON),
          email: await decryptStoredPii(row.email, "email", READ_REASON),
          requestedAt: row.insertedAt.toString(),
        })),
      );
      const data: JoinLinkData = {
        link: link ? { token: joinLinkToken(link, secret), role: link.role } : null,
        roles: joinRoles(opts, query.user.roles, ctx),
        requests: requests.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt)),
      };
      return data;
    },
  });
}
