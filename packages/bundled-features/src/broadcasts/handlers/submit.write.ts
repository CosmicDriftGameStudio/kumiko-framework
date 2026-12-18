import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { inAppTarget } from "../../channel-in-app/index.ts";
import { resolveAudience } from "../audience.ts";
import {
  BroadcastErrors,
  BroadcastNotifications,
  BroadcastScreens,
  BroadcastState,
  broadcastScreenQn,
} from "../constants.ts";
import { failBroadcast, linkIsComplete } from "../rules.ts";
import { broadcastDb, broadcastExecutor, listApproverIds, loadBroadcast } from "../store.ts";

import { hidden, operator, seen, systemUser } from "./shared.ts";

export const submitBroadcastWrite = defineWriteHandler({
  name: "submit",
  schema: seen,
  access: operator,
  agent: hidden,
  description:
    "Hands a draft to the other operators for approval. Needs at least one other active operator who could approve it (not the author, not the one who last changed it); the others get a message with a link.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.draft) return failBroadcast(BroadcastErrors.wrongState);
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    if (!linkIsComplete(row)) return failBroadcast(BroadcastErrors.incomplete);
    const others = await listApproverIds(db, row, event.user.id);
    if (others.length === 0) return failBroadcast(BroadcastErrors.needsSecondAdmin);
    const audience = await resolveAudience(db, row);
    if (audience.recipients.length === 0) return failBroadcast(BroadcastErrors.noRecipients);
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          state: BroadcastState.inReview,
          submittedByUserId: event.user.id,
          submittedAt: Temporal.Now.instant(),
          rejectionNote: null,
          rejectedByUserId: null,
          rejectedAt: null,
        },
      },
      systemUser,
      db,
    );
    if (!updated.isSuccess) return updated;
    await ctx.notify?.(BroadcastNotifications.approvalRequested, {
      to: others,
      idempotencyKey: `broadcast-review:${row.id}:${row.version}`,
      data: {
        subject: row.subject,
        target: inAppTarget(broadcastScreenQn(BroadcastScreens.detail), row.id),
      },
    });
    return { isSuccess: true, data: { id: row.id } };
  },
});
