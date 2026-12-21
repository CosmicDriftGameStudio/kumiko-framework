import {
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  BroadcastErrors,
  BroadcastHandlers,
  BroadcastLimits,
  BroadcastState,
} from "../constants.ts";
import { backToDraft, failBroadcast, isOwnText } from "../rules.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";

import { hidden, openBroadcast, operator, seen } from "./shared.ts";

export const rejectBroadcastWrite = defineWriteHandler({
  name: "reject",
  schema: seen.extend({
    note: z.string().trim().min(BroadcastLimits.reasonMin).max(BroadcastLimits.reasonMax),
  }),
  access: operator,
  agent: hidden,
  description:
    "Sends a submitted broadcast back to draft with a sentence for the author. Whoever wrote or submitted it cannot reject it; they take it back instead.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: (broadcast) => broadcast.state === BroadcastState.inReview,
    });
    if ("isSuccess" in row) return row;
    if (isOwnText(row, event.user.id)) return failBroadcast(BroadcastErrors.sameAuthor);
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          ...backToDraft(row, event.user.id),
          rejectionNote: event.payload.note,
          rejectedByUserId: event.user.id,
          rejectedAt: Temporal.Now.instant(),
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
        kind: "rejected",
        broadcastId: row.id,
        to: [...new Set([row.lastChangedByUserId, row.writtenByUserId])],
        idempotencyKey: `broadcast-rejected:${row.id}:${row.version}`,
        subject: row.subject,
        note: event.payload.note,
      },
    );
    if (!notified.isSuccess) return notified;
    return { isSuccess: true, data: { id: row.id } };
  },
});
