import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { BroadcastState } from "../constants.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";
import { hidden, idSchema, openBroadcast, operator } from "./shared.ts";

export const removeBroadcastWrite = defineWriteHandler({
  name: "remove",
  schema: idSchema,
  access: operator,
  agent: hidden,
  description:
    "Deletes a draft, also one that came back after a rejection or a recall, together with the rejection reason. What is in review, approved or sent is kept.",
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
