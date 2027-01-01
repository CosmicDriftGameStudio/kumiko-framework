import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { joinLinkExecutor, ownDb, ownLink } from "../join-link.ts";

export function createJoinLinkDisableHandler() {
  return defineWriteHandler({
    name: "join-link-disable",
    schema: z.object({}),
    access: { roles: access.admin },
    systemScope: true,
    agent: { expose: false, risk: "high" },
    description: "Switches the tenant's open invite link off.",
    handler: async (event, ctx) => {
      const db = ownDb(ctx, event.user);
      const existing = await ownLink(db, event.user.tenantId);
      if (existing) {
        const removed = await joinLinkExecutor.delete({ id: existing.id }, event.user, db);
        if (!removed.isSuccess) return removed;
      }
      return { isSuccess: true as const, data: { kind: "join-link-disabled" as const } };
    },
  });
}
