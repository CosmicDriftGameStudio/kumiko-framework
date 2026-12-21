import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { BroadcastState } from "../constants.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";

import { hidden, openBroadcast, operator, seen } from "./shared.ts";

export const cancelBroadcastWrite = defineWriteHandler({
  name: "cancel",
  schema: seen,
  access: operator,
  agent: hidden,
  description:
    "Ends a broadcast for good; it cannot be resumed afterwards. The detail page offers this for a stopped broadcast, the handler also accepts an approved one that has not started.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: (broadcast) =>
        broadcast.state === BroadcastState.stopped || broadcast.state === BroadcastState.approved,
      version: event.payload.version,
    });
    if ("isSuccess" in row) return row;
    const cancelled = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          state: BroadcastState.cancelled,
          cancelledByUserId: event.user.id,
          cancelledAt: Temporal.Now.instant(),
        },
      },
      event.user,
      db,
    );
    if (!cancelled.isSuccess) return cancelled;
    return { isSuccess: true, data: { id: row.id } };
  },
});
