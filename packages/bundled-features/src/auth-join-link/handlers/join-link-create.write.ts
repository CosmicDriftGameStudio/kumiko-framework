import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { AuthErrors, checkAssignableInviteRole } from "../../auth-email-password/index.ts";
import { unprocessable } from "../../shared/index.ts";
import { isAdministratorRole, joinLinkExecutor, ownDb, ownLink } from "../join-link.ts";
import { joinInviteRolePolicy, joinRoles } from "../join-roles.ts";

function done(kind: "join-link-created" | "join-link-role-changed") {
  return { isSuccess: true as const, data: { kind } };
}

// Without a role this is "new link": the old row goes, so the old link stops working at once. A
// role alone changes what the shared link hands out and keeps it working.
export function createJoinLinkCreateHandler() {
  return defineWriteHandler({
    name: "join-link-create",
    schema: z.object({ role: z.string().min(1).max(50).optional() }),
    access: { roles: access.admin },
    systemScope: true,
    agent: { expose: false, risk: "high" },
    description:
      "Creates the tenant's open invite link, replacing an earlier one, which stops working. With a role and an existing link it only changes that link's role.",
    handler: async (event, ctx) => {
      const db = ownDb(ctx, event.user);
      const existing = await ownLink(db, event.user.tenantId);
      const role = event.payload.role ?? existing?.role ?? joinRoles(event.user.roles, ctx)[0];
      if (role === undefined || isAdministratorRole(role)) {
        return unprocessable(AuthErrors.joinLinkAdminRole, "auth.errors.joinLinkAdminRole");
      }
      const rejection = checkAssignableInviteRole(
        joinInviteRolePolicy(ctx),
        event.user.roles,
        role,
        ctx,
      );
      if (rejection) return rejection;
      if (existing && event.payload.role !== undefined) {
        const updated = await joinLinkExecutor.update(
          { id: existing.id, version: existing.version, changes: { role } },
          event.user,
          db,
        );
        if (!updated.isSuccess) return updated;
        return done("join-link-role-changed");
      }
      if (existing) {
        const removed = await joinLinkExecutor.delete({ id: existing.id }, event.user, db);
        if (!removed.isSuccess) return removed;
      }
      const created = await joinLinkExecutor.create({ role }, event.user, db);
      if (!created.isSuccess) return created;
      return done("join-link-created");
    },
  });
}
