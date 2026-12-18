import {
  access,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { BroadcastErrors, BroadcastState } from "../constants.ts";
import {
  type BroadcastContent,
  contentChanges,
  contentSchema,
  DRAFT_RESET,
  failBroadcast,
  isEditable,
  linkIsComplete,
} from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

const systemUser = createSystemUser(SYSTEM_TENANT_ID);
const idSchema = z.object({ id: z.string().uuid() });
const operator = { roles: access.systemAdmin };
const hidden = { expose: false, risk: "high" } as const;

function blank(id: string, userId: string, content: BroadcastContent) {
  return {
    id,
    ...contentChanges(content),
    state: BroadcastState.draft,
    round: 1,
    writtenByUserId: userId,
    lastChangedByUserId: userId,
    submittedByUserId: null,
    submittedAt: null,
    approvedByUserId: null,
    approvedAt: null,
    stoppedByUserId: null,
    stoppedAt: null,
    cancelledByUserId: null,
    cancelledAt: null,
    stopReason: null,
    rejectionNote: null,
    recipientCount: null,
    excludedCount: null,
    excludedJson: null,
  };
}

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
      blank(id, event.user.id, event.payload),
      systemUser,
      broadcastDb(ctx),
    );
    if (!created.isSuccess) return created;
    return { isSuccess: true, data: { id } };
  },
});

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
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (!isEditable(row)) return failBroadcast(BroadcastErrors.wrongState);
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const updated = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          ...contentChanges(event.payload),
          ...(row.state === BroadcastState.draft ? {} : DRAFT_RESET),
          lastChangedByUserId: event.user.id,
          rejectionNote: null,
        },
      },
      systemUser,
      db,
    );
    if (!updated.isSuccess) return updated;
    if (row.state !== BroadcastState.draft) {
      await db.deleteMany(broadcastRecipientsTable, { broadcastId: row.id });
    }
    return { isSuccess: true, data: { id: row.id } };
  },
});

export const copyBroadcastWrite = defineWriteHandler({
  name: "copy",
  schema: idSchema,
  access: operator,
  agent: hidden,
  description: "Makes a new draft from the text, recipients and time of an existing broadcast.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    const id = generateId();
    const created = await broadcastExecutor.create(
      {
        ...blank(id, event.user.id, {
          subject: row.subject,
          text: row.text,
          scope: row.scope,
          reach: row.reach,
        }),
        linkUrl: row.linkUrl,
        linkLabel: row.linkLabel,
        chosenTenantIds: row.chosenTenantIds,
        sendAt: row.sendAt,
      },
      systemUser,
      db,
    );
    if (!created.isSuccess) return created;
    return { isSuccess: true, data: { id } };
  },
});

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
