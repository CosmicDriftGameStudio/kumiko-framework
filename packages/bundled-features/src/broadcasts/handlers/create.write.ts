import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { BroadcastErrors } from "../constants.ts";
import { contentSchema, failBroadcast, linkIsComplete } from "../rules.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";
import { blankBroadcast, hidden, operator, systemUser } from "./shared.ts";

export const createBroadcastWrite = defineWriteHandler({
  name: "create",
  schema: contentSchema,
  access: operator,
  agent: hidden,
  description:
    "Writes a new broadcast as a draft. Nothing is sent before a second operator approves it.",
  systemScope: true,
  handler: async (event, ctx) => {
    if (!linkIsComplete(event.payload)) return failBroadcast(BroadcastErrors.incomplete);
    const id = generateId();
    const created = await broadcastExecutor.create(
      blankBroadcast(id, event.user.id, event.payload),
      systemUser,
      broadcastDb(ctx),
    );
    if (!created.isSuccess) return created;
    return { isSuccess: true, data: { id } };
  },
});
