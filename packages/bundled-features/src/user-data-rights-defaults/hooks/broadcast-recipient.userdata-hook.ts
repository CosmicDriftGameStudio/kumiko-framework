import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import {
  type BroadcastRecipientRow,
  broadcastRecipientsTable,
  detachDeletedPerson,
} from "../../broadcasts/index.ts";
import { featureMounted } from "./feature-mounted.ts";

export const broadcastRecipientExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "broadcasts")) return null;
  const rows = await ctx.db.selectMany<
    Pick<BroadcastRecipientRow, "broadcastId" | "state" | "createdAt">
  >(broadcastRecipientsTable, { userId: ctx.userId });
  if (rows.length === 0) return null;
  return {
    entity: "broadcast-recipient",
    rows: rows.map((r) => ({
      broadcastId: r.broadcastId,
      state: r.state,
      createdAt: r.createdAt.toString(),
    })),
  };
};

// The send list names the person only by id, but its rows are the sums of a proof that must read
// the same in a year. So the row stays with its outcome and loses the id instead of being deleted.
// It runs before the delivery hooks, which drop the person's queued mails and change that outcome.
export const broadcastRecipientDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: broadcasts not mounted, its table does not exist.
  if (!featureMounted(ctx, "broadcasts")) return;
  await detachDeletedPerson(ctx.db, ctx.userId);
};
