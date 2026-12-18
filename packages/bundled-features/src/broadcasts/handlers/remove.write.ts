import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { BroadcastErrors, BroadcastState } from "../constants.ts";
import { failBroadcast } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { hidden, idSchema, operator, systemUser } from "./shared.ts";

export const removeBroadcastWrite = defineWriteHandler({
  name: "remove",
  schema: idSchema,
  access: operator,
  agent: hidden,
  description: "Deletes a draft. Anything that was submitted or sent is kept for the record.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.draft) return failBroadcast(BroadcastErrors.wrongState);
    const deleted = await broadcastExecutor.delete({ id: row.id }, systemUser, db);
    if (!deleted.isSuccess) return deleted;
    return { isSuccess: true, data: { id: row.id } };
  },
});
