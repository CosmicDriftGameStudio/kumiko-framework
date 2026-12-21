import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  type Audience,
  chosenTenantIdsOf,
  inactiveTenantIds,
  resolveAudience,
} from "../audience.ts";
import { BroadcastState, LIST_PAGE_SIZE } from "../constants.ts";
import { loadResults } from "../results.ts";
import { broadcastDb } from "../store.ts";
import { type BroadcastRow, broadcastsTable } from "../tables.ts";
import { listFilter, moment, resultColumnText, textOf } from "./query-text.ts";
import { operator } from "./shared.ts";

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}/;

// The period is picked in calendar days of the reader, the same zone the list shows its times in.
function dayStart(
  value: string | undefined,
  timeZone: string,
  addDays = 0,
): Temporal.Instant | undefined {
  const day = value === undefined ? undefined : CALENDAR_DAY.exec(value)?.[0];
  if (day === undefined || Number.isNaN(Date.parse(day))) return undefined;
  return Temporal.PlainDate.from(day).add({ days: addDays }).toZonedDateTime(timeZone).toInstant();
}

export const listBroadcastsQuery = defineQueryHandler({
  name: "list",
  schema: z.object({
    search: z.string().trim().max(128).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    filters: z.array(listFilter).max(2).optional(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(LIST_PAGE_SIZE),
  }),
  access: operator,
  agent: { expose: false },
  description: "Lists the broadcasts, newest first, with state, recipients, time and result.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = broadcastDb(ctx);
    const text = textOf(ctx);
    const states = (query.payload.filters ?? []).flatMap((f) => f.value);
    const needle = query.payload.search?.toLowerCase();
    const from = dayStart(query.payload.from, ctx.tz.user);
    const toEnd = dayStart(query.payload.to, ctx.tz.user, 1);
    // State and period narrow the query itself, so the pages are cut from what matches.
    const where = {
      ...(states.length > 0 && { state: states }),
      ...((from !== undefined || toEnd !== undefined) && {
        insertedAt: {
          ...(from !== undefined && { gte: from }),
          ...(toEnd !== undefined && { lt: toEnd }),
        },
      }),
    };
    const newestFirst = [
      { col: "insertedAt", direction: "desc" },
      { col: "id", direction: "desc" },
    ] as const;
    const { offset, limit } = query.payload;
    let total: number;
    let rows: readonly BroadcastRow[];
    if (needle === undefined || needle === "") {
      total = await db.count(broadcastsTable, where);
      rows = await selectMany<BroadcastRow>(db, broadcastsTable, where, {
        orderBy: newestFirst,
        limit,
        offset,
      });
    } else {
      // The subject search ignores case, which the query cannot: find the matches first, then cut the page.
      const subjects = await selectMany<Pick<BroadcastRow, "id" | "subject">>(
        db,
        broadcastsTable,
        where,
        { fields: ["id", "subject"], orderBy: newestFirst },
      );
      const matches = subjects.filter((row) => row.subject.toLowerCase().includes(needle));
      total = matches.length;
      const ids = matches.slice(offset, offset + limit).map((row) => row.id);
      rows =
        ids.length === 0
          ? []
          : await selectMany<BroadcastRow>(
              db,
              broadcastsTable,
              { id: ids },
              { orderBy: newestFirst },
            );
    }
    let inactiveIds: Promise<string[]> | undefined;
    const inactiveOnce = () => (inactiveIds ??= inactiveTenantIds(db));
    const audiences = new Map<string, Promise<Audience>>();
    const audienceOf = (row: BroadcastRow): Promise<Audience> => {
      const key = JSON.stringify([
        row.scope,
        row.reach,
        chosenTenantIdsOf(row).sort(compareByCodepoint),
      ]);
      const known = audiences.get(key);
      if (known !== undefined) return known;
      const resolving = resolveAudience(db, row);
      audiences.set(key, resolving);
      return resolving;
    };
    return {
      total,
      nextCursor: null,
      rows: await Promise.all(
        rows.map(async (row) => {
          const started =
            row.state !== BroadcastState.draft && row.state !== BroadcastState.inReview;
          // ponytail: reads every recipient of one page of messages; store the sums once done if lists get slow.
          const results = started ? await loadResults(db, row, await inactiveOnce()) : undefined;
          const recipientCount = row.recipientCount ?? (await audienceOf(row)).recipients.length;
          return {
            id: row.id,
            subject: row.subject,
            state: row.state,
            insertedAt: row.insertedAt,
            recipientsText: text("broadcasts.who.count", {
              n: recipientCount.toLocaleString(ctx.locale),
            }),
            whenText:
              row.sendAt === null
                ? text("broadcasts.when.afterApproval")
                : moment(row.sendAt, ctx.tz.user, ctx.locale),
            resultText: resultColumnText(row, results, text, ctx.locale),
          };
        }),
      ),
    };
  },
});
