import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { BroadcastScope, BroadcastState } from "../constants.ts";
import { loadResults } from "../results.ts";
import { broadcastDb } from "../store.ts";
import { type BroadcastRow, broadcastsTable } from "../tables.ts";
import { listFilter, MAX_ROWS, moment, resultSentence, textOf } from "./query-text.ts";
import { operator } from "./shared.ts";

export const listBroadcastsQuery = defineQueryHandler({
  name: "list",
  schema: z.object({
    search: z.string().trim().max(128).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    filters: z.array(listFilter).max(2).optional(),
  }),
  access: operator,
  agent: { expose: false },
  description: "Lists the broadcasts, newest first, with state, recipients, time and result.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = broadcastDb(ctx);
    const text = textOf(ctx);
    const states = new Set<string>((query.payload.filters ?? []).flatMap((f) => f.value));
    const needle = query.payload.search?.toLowerCase();
    const all = await selectMany<BroadcastRow>(
      db,
      broadcastsTable,
      {},
      {
        orderBy: { col: "insertedAt", direction: "desc" },
        limit: MAX_ROWS,
      },
    );
    const from = query.payload.from === undefined ? undefined : Date.parse(query.payload.from);
    const to = query.payload.to === undefined ? undefined : Date.parse(query.payload.to);
    const rows = all.filter((row) => {
      if (states.size > 0 && !states.has(row.state)) return false;
      if (needle !== undefined && !row.subject.toLowerCase().includes(needle)) return false;
      const at = row.insertedAt.epochMilliseconds;
      return (
        (from === undefined || at >= from) && (to === undefined || at <= to + 24 * 3600 * 1000)
      );
    });
    return {
      rows: await Promise.all(
        rows.map(async (row) => {
          const started =
            row.state !== BroadcastState.draft && row.state !== BroadcastState.inReview;
          const results =
            row.state === BroadcastState.approved || !started
              ? undefined
              : await loadResults(db, row);
          return {
            id: row.id,
            subject: row.subject,
            state: row.state,
            insertedAt: row.insertedAt,
            recipientsText:
              row.recipientCount === null
                ? text(
                    row.scope === BroadcastScope.all
                      ? "broadcasts.who.all"
                      : "broadcasts.who.chosen",
                  )
                : text("broadcasts.who.count", {
                    n: row.recipientCount.toLocaleString(ctx.locale),
                  }),
            whenText:
              row.sendAt === null
                ? text("broadcasts.when.afterApproval")
                : moment(row.sendAt, ctx.tz.user, ctx.locale),
            resultText: results === undefined ? "" : resultSentence(results, text, ctx.locale),
          };
        }),
      ),
    };
  },
});
