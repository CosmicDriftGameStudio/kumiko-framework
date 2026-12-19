import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { BroadcastErrors, BroadcastState } from "../constants.ts";
import { failBroadcast } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";

import { hidden, operator, seen, systemUser } from "./shared.ts";

export const cancelBroadcastWrite = defineWriteHandler({
  name: "cancel",
  schema: seen,
  access: operator,
  agent: hidden,
  description: "Ends a stopped or approved broadcast for good; it cannot be resumed afterwards.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.stopped && row.state !== BroadcastState.approved) {
      return failBroadcast(BroadcastErrors.wrongState);
    }
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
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
      systemUser,
      db,
    );
    if (!cancelled.isSuccess) return cancelled;
    return { isSuccess: true, data: { id: row.id } };
  },
});
