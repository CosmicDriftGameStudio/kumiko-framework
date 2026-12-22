import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { BroadcastState } from "../constants.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";
import { hidden, idSchema, openBroadcast, operator } from "./shared.ts";

export const removeBroadcastWrite = defineWriteHandler({
  name: "remove",
  schema: idSchema,
  access: operator,
  agent: hidden,
  description: "Deletes a draft. Anything that was submitted or sent is kept for the record.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: (broadcast) => broadcast.state === BroadcastState.draft,
    });
    if ("isSuccess" in row) return row;
    const deleted = await broadcastExecutor.delete({ id: row.id }, event.user, db);
    if (!deleted.isSuccess) return deleted;
    return { isSuccess: true, data: { id: row.id } };
  },
});
