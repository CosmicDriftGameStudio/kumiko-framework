import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { BroadcastErrors, BroadcastState } from "../constants.ts";
import { backToDraft, failBroadcast } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

import { hidden, operator, seen, systemUser } from "./shared.ts";

export const recallBroadcastWrite = defineWriteHandler({
  name: "recall",
  schema: seen,
  access: operator,
  agent: hidden,
  description: "Takes a submitted or approved broadcast back to draft before anything was sent.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.inReview && row.state !== BroadcastState.approved) {
      return failBroadcast(BroadcastErrors.wrongState);
    }
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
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
      systemUser,
      db,
    );
    if (!updated.isSuccess) return updated;
    await db.deleteMany(broadcastRecipientsTable, { broadcastId: row.id });
    return { isSuccess: true, data: { id: row.id } };
  },
});
