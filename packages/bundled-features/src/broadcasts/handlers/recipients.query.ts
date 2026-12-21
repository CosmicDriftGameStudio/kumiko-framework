import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { loadTenantNames } from "../../delivery/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { resolveAudience } from "../audience.ts";
import { RECIPIENT_PAGE_SIZE } from "../constants.ts";
import { loadResults, type PersonResult } from "../results.ts";
import { broadcastDb, loadBroadcast } from "../store.ts";
import { type BroadcastRecipientRow, broadcastRecipientsTable } from "../tables.ts";
import { textOf } from "./query-text.ts";
import { operator } from "./shared.ts";

export const broadcastRecipientsQuery = defineQueryHandler({
  name: "recipients",
  schema: z.object({
    id: z.string().uuid(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(RECIPIENT_PAGE_SIZE),
  }),
  access: operator,
  agent: { expose: false },
  description:
    "Lists the people of a broadcast page by page: counted now while open, as frozen after approval, then with what became of each message.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = broadcastDb(ctx);
    const text = textOf(ctx);
    const row = await loadBroadcast(db, query.payload.id);
    if (row === undefined) return { rows: [], total: 0, nextCursor: null };
    // Before approval nobody is frozen yet: the list is the same count the approval would freeze.
    const frozen = row.recipientCount !== null;
    const { offset, limit } = query.payload;
    const preview = frozen ? [] : (await resolveAudience(db, row)).recipients;
    const total = frozen
      ? await db.count(broadcastRecipientsTable, { broadcastId: row.id })
      : preview.length;
    const people: readonly {
      readonly userId: string;
      readonly tenantId: string;
      readonly result?: PersonResult | null;
    }[] = frozen
      ? await selectMany<Pick<BroadcastRecipientRow, "userId" | "tenantId" | "result">>(
          db,
          broadcastRecipientsTable,
          { broadcastId: row.id },
          { fields: ["userId", "tenantId", "result"], orderBy: { col: "id" }, limit, offset },
        )
      : preview.slice(offset, offset + limit);
    const results = frozen ? await loadResults(db, row) : undefined;
    const names = await resolveUserDisplayNames(
      db,
      people.map((p) => p.userId),
    );
    const tenantNames = await loadTenantNames(
      db,
      people.map((p) => p.tenantId),
    );
    const label = (result: PersonResult | undefined): string =>
      results === undefined
        ? text("broadcasts.person.not-approved")
        : text(`broadcasts.person.${result ?? "waiting"}`);
    return {
      total,
      nextCursor: null,
      rows: people.map((p) => ({
        id: p.userId,
        name:
          p.result == null
            ? (names.get(p.userId) ?? "?")
            : text("broadcasts.recipients.deletedAccount"),
        // The tenant of a detached row may be gone; its bare id would say nothing here.
        tenantName: tenantNames.get(p.tenantId) ?? text("broadcasts.recipients.deletedTenant"),
        resultText: label(results?.perUser.get(p.userId)),
      })),
    };
  },
});
