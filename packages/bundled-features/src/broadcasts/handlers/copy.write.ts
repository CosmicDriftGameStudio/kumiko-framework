import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { BroadcastErrors } from "../constants.ts";
import { failBroadcast } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { blankBroadcast, hidden, idSchema, operator, systemUser } from "./shared.ts";

export const copyBroadcastWrite = defineWriteHandler({
  name: "copy",
  schema: idSchema,
  access: operator,
  agent: hidden,
  description:
    "Makes a new draft from the text and recipients of an existing broadcast; the send time is left empty.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    const id = generateId();
    const created = await broadcastExecutor.create(
      {
        ...blankBroadcast(id, event.user.id, {
          subject: row.subject,
          text: row.text,
          scope: row.scope,
          reach: row.reach,
        }),
        linkUrl: row.linkUrl,
        linkLabel: row.linkLabel,
        chosenTenantIds: row.chosenTenantIds,
        // A copy is a new message: the old date would be in the past by the time it is approved.
        sendAt: null,
      },
      systemUser,
      db,
    );
    if (!created.isSuccess) return created;
    return { isSuccess: true, data: { id } };
  },
});
