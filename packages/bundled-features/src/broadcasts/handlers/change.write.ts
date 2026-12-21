import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { BroadcastErrors, BroadcastState } from "../constants.ts";
import {
  backToDraft,
  contentChanges,
  contentSchema,
  failBroadcast,
  isEditable,
  linkIsComplete,
} from "../rules.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import { hidden, openBroadcast, operator } from "./shared.ts";

export const changeBroadcastWrite = defineWriteHandler({
  name: "change",
  schema: contentSchema.extend({ id: z.string().uuid(), version: z.number().int() }),
  access: operator,
  agent: hidden,
  description:
    "Changes the text, the recipients or the time of a broadcast that has not started sending. An approval already given is taken back and the broadcast is a draft again.",
  systemScope: true,
  handler: async (event, ctx) => {
    if (!linkIsComplete(event.payload)) return failBroadcast(BroadcastErrors.incomplete);
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: isEditable,
      version: event.payload.version,
    });
    if ("isSuccess" in row) return row;
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          ...contentChanges(event.payload),
          ...(row.state === BroadcastState.draft ? {} : backToDraft(row, event.user.id)),
          lastChangedByUserId: event.user.id,
          rejectionNote: null,
          rejectedByUserId: null,
          rejectedAt: null,
        },
      },
      event.user,
      db,
    );
    if (!updated.isSuccess) return updated;
    if (row.state !== BroadcastState.draft) {
      await db.deleteMany(broadcastRecipientsTable, { broadcastId: row.id });
    }
    return { isSuccess: true, data: { id: row.id } };
  },
});
