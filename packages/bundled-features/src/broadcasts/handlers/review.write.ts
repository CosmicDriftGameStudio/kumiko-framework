import {
  access,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { inAppTarget } from "../../channel-in-app/index.ts";
import { resolveAudience } from "../audience.ts";
import {
  BroadcastErrors,
  BroadcastNotifications,
  BroadcastScreens,
  BroadcastState,
  broadcastScreenQn,
  RecipientState,
} from "../constants.ts";
import { DRAFT_RESET, failBroadcast, isOwnText, linkIsComplete } from "../rules.ts";
import { broadcastDb, broadcastExecutor, listApproverIds, loadBroadcast } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

const systemUser = createSystemUser(SYSTEM_TENANT_ID);
const operator = { roles: access.systemAdmin };
const hidden = { expose: false, risk: "high" } as const;
const seen = z.object({ id: z.string().uuid(), version: z.number().int() });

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
        changes: { ...DRAFT_RESET, rejectionNote: event.payload.note },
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

export const recallBroadcastWrite = defineWriteHandler({
  name: "recall",
  schema: seen,
  access: operator,
  agent: hidden,
  description: "Takes a submitted or approved broadcast back to draft before anything was sent.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.inReview && row.state !== BroadcastState.approved) {
      return failBroadcast(BroadcastErrors.wrongState);
    }
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: { ...DRAFT_RESET, lastChangedByUserId: event.user.id, rejectionNote: null },
      },
      systemUser,
      db,
    );
    if (!updated.isSuccess) return updated;
    await db.deleteMany(broadcastRecipientsTable, { broadcastId: row.id });
    return { isSuccess: true, data: { id: row.id } };
  },
});
