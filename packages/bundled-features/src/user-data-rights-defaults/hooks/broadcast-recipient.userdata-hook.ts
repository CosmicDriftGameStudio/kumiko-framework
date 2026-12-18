import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { broadcastRecipientsTable } from "../../broadcasts/tables.ts";
import { featureMounted } from "./feature-mounted.ts";

// The send list of a broadcast names the person only by id and has no event stream, so a direct
// DELETE is rebuild-safe. The sums of the broadcast stay: they count rows, they do not name anyone.

export const broadcastRecipientExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "broadcasts")) return null;
  const rows = await ctx.db.selectMany(broadcastRecipientsTable, { userId: ctx.userId });
  if (rows.length === 0) return null;
  return {
    entity: "broadcast-recipient",
    rows: rows.map((r) => ({ state: r["state"] ?? null, round: r["round"] ?? null })),
  };
};

export const broadcastRecipientDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: broadcasts not mounted, its table does not exist.
  if (!featureMounted(ctx, "broadcasts")) return;
  await ctx.db.deleteMany(broadcastRecipientsTable, { userId: ctx.userId });
};
