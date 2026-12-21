import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { BroadcastState } from "../constants.ts";
import { backToDraft } from "../rules.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

import { hidden, openBroadcast, operator, seen } from "./shared.ts";

export const recallBroadcastWrite = defineWriteHandler({
  name: "recall",
  schema: seen,
  access: operator,
  agent: hidden,
  description: "Takes a submitted or approved broadcast back to draft before anything was sent.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: (broadcast) =>
        broadcast.state === BroadcastState.inReview || broadcast.state === BroadcastState.approved,
      version: event.payload.version,
    });
    if ("isSuccess" in row) return row;
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          ...backToDraft(row, event.user.id),
          rejectionNote: null,
          rejectedByUserId: null,
          rejectedAt: null,
        },
      },
      event.user,
      db,
    );
    if (!updated.isSuccess) return updated;
    await db.deleteMany(broadcastRecipientsTable, { broadcastId: row.id });
    return { isSuccess: true, data: { id: row.id } };
  },
});
