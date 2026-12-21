import {
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { resolveAudience } from "../audience.ts";
import { BroadcastErrors, BroadcastHandlers, BroadcastState } from "../constants.ts";
import { failBroadcast, linkIsComplete } from "../rules.ts";
import { broadcastDb, broadcastExecutor, listApproverIds } from "../store.ts";

import { hidden, openBroadcast, operator, seen } from "./shared.ts";

export const submitBroadcastWrite = defineWriteHandler({
  name: "submit",
  schema: seen,
  access: operator,
  agent: hidden,
  description:
    "Hands a draft to the other operators for approval. Needs at least one other active operator who could approve it (not the author, not the one who last changed it); the others get a message with a link.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: (broadcast) => broadcast.state === BroadcastState.draft,
      version: event.payload.version,
    });
    if ("isSuccess" in row) return row;
    if (!linkIsComplete(row)) return failBroadcast(BroadcastErrors.incomplete);
    const others = await listApproverIds(db, row, event.user.id);
    if (others.length === 0) return failBroadcast(BroadcastErrors.needsSecondAdmin);
    const audience = await resolveAudience(db, row);
    if (audience.recipients.length === 0) return failBroadcast(BroadcastErrors.noRecipients);
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          state: BroadcastState.inReview,
          submittedByUserId: event.user.id,
          submittedAt: Temporal.Now.instant(),
          rejectionNote: null,
          rejectedByUserId: null,
          rejectedAt: null,
        },
      },
      event.user,
      db,
    );
    if (!updated.isSuccess) return updated;
    const notified = await ctx.dispatch.writeAs(
      createSystemUser(SYSTEM_TENANT_ID),
      BroadcastHandlers.notifyOperators,
      {
        kind: "approvalRequested",
        broadcastId: row.id,
        to: others,
        idempotencyKey: `broadcast-review:${row.id}:${row.version}`,
        subject: row.subject,
      },
    );
    if (!notified.isSuccess) return notified;
    return { isSuccess: true, data: { id: row.id } };
  },
});
