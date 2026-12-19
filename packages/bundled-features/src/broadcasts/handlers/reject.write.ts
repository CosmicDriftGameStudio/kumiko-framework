import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { inAppTarget } from "../../channel-in-app/index.ts";
import {
  BroadcastErrors,
  BroadcastNotifications,
  BroadcastScreens,
  BroadcastState,
  broadcastScreenQn,
} from "../constants.ts";
import { backToDraft, failBroadcast, isOwnText } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";

import { hidden, operator, seen, systemUser } from "./shared.ts";

export const rejectBroadcastWrite = defineWriteHandler({
  name: "reject",
  schema: seen.extend({ note: z.string().trim().min(3).max(300) }),
  access: operator,
  agent: hidden,
  description:
    "Sends a submitted broadcast back to draft with a sentence for the author. Whoever wrote or submitted it cannot reject it; they take it back instead.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.inReview) return failBroadcast(BroadcastErrors.wrongState);
    if (isOwnText(row, event.user.id)) return failBroadcast(BroadcastErrors.sameAuthor);
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          ...backToDraft(row, event.user.id),
          rejectionNote: event.payload.note,
          rejectedByUserId: event.user.id,
          rejectedAt: Temporal.Now.instant(),
        },
      },
      systemUser,
      db,
    );
    if (!updated.isSuccess) return updated;
    await ctx.notify?.(BroadcastNotifications.rejected, {
      to: [row.lastChangedByUserId, row.writtenByUserId].filter(
        (id, i, all) => all.indexOf(id) === i,
      ),
      idempotencyKey: `broadcast-rejected:${row.id}:${row.version}`,
      data: {
        subject: row.subject,
        note: event.payload.note,
        target: inAppTarget(broadcastScreenQn(BroadcastScreens.detail), row.id),
      },
    });
    return { isSuccess: true, data: { id: row.id } };
  },
});
