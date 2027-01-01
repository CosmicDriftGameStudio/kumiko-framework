import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  type JoinRequestRow,
  joinRequestExecutor,
  joinRequestsTable,
  ownDb,
} from "../join-link.ts";

export function createJoinRequestDeclineHandler() {
  return defineWriteHandler({
    name: "join-request-decline",
    schema: z.object({ id: z.uuid() }),
    access: { roles: access.admin },
    systemScope: true,
    agent: { expose: false, risk: "high" },
    description: "Discards a request to join without telling the person.",
    handler: async (event, ctx) => {
      const db = ownDb(ctx, event.user);
      const { id } = event.payload;
      // forget() of an unknown id succeeds, so the tenant's own row has to be proven first.
      const row = await db.fetchOne<JoinRequestRow>(joinRequestsTable, {
        id,
        tenantId: event.user.tenantId,
      });
      if (!row) return writeFailure(new NotFoundError("join-request", id));
      const removed = await joinRequestExecutor.forget({ id }, event.user, db);
      if (!removed.isSuccess) return removed;
      return { isSuccess: true as const, data: { kind: "declined" as const } };
    },
  });
}
