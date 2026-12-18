import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { resolveAudience } from "../audience.ts";
import { BroadcastErrors, BroadcastState, RecipientState } from "../constants.ts";
import { failBroadcast, isOwnText } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

import { hidden, operator, seen, systemUser } from "./shared.ts";

export const approveBroadcastWrite = defineWriteHandler({
  name: "approve",
  schema: seen.extend({ expectedCount: z.number().int().min(0) }),
  access: operator,
  agent: hidden,
  description:
    "Approves a broadcast that was submitted. Only an operator who neither wrote, last changed nor submitted it may do so, and only for the version and the recipient count they saw. The recipients are frozen here.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.inReview) return failBroadcast(BroadcastErrors.wrongState);
    if (isOwnText(row, event.user.id)) return failBroadcast(BroadcastErrors.sameAuthor);
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const audience = await resolveAudience(db, row);
    if (audience.recipients.length === 0) return failBroadcast(BroadcastErrors.noRecipients);
    if (audience.recipients.length !== event.payload.expectedCount) {
      return failBroadcast(BroadcastErrors.countChanged, {
        seen: event.payload.expectedCount,
        now: audience.recipients.length,
      });
    }
    await db.deleteMany(broadcastRecipientsTable, { broadcastId: row.id });
    // ponytail: one insert per person; a batch insert if approving 50,000 recipients gets slow.
    for (const recipient of audience.recipients) {
      await db.insertOne(broadcastRecipientsTable, {
        id: generateId(),
        tenantId: recipient.tenantId,
        broadcastId: row.id,
        userId: recipient.userId,
        state: RecipientState.waiting,
        mailOnly: false,
      });
    }
    const excludedCount = audience.excluded.reduce((sum, group) => sum + group.count, 0);
    const approved = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          state: BroadcastState.approved,
          approvedByUserId: event.user.id,
          approvedAt: Temporal.Now.instant(),
          approvalWithdrawnByUserId: null,
          approvalWithdrawnAt: null,
          recipientCount: audience.recipients.length,
          excludedCount,
          excludedJson: JSON.stringify(audience.excluded),
        },
      },
      systemUser,
      db,
    );
    if (!approved.isSuccess) return approved;
    return { isSuccess: true, data: { id: row.id, recipientCount: audience.recipients.length } };
  },
});
