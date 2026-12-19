import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { loadTenantNames } from "../../delivery/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { resolveAudience } from "../audience.ts";
import { loadResults, type PersonResult } from "../results.ts";
import { broadcastDb, loadBroadcast } from "../store.ts";
import { type BroadcastRecipientRow, broadcastRecipientsTable } from "../tables.ts";
import { MAX_RECIPIENT_ROWS, textOf } from "./query-text.ts";
import { operator } from "./shared.ts";

export const broadcastRecipientsQuery = defineQueryHandler({
  name: "recipients",
  schema: z.object({ id: z.string().uuid() }),
  access: operator,
  agent: { expose: false },
  description:
    "Lists the people of a broadcast, the first 500: counted now while open, as frozen after approval, then with what became of each message.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = broadcastDb(ctx);
    const text = textOf(ctx);
    const row = await loadBroadcast(db, query.payload.id);
    if (row === undefined) return { rows: [] };
    // Before approval nobody is frozen yet: the list is the same count the approval would freeze.
    const frozen = row.recipientCount !== null;
    const people: readonly {
      readonly userId: string;
      readonly tenantId: string;
      readonly result?: PersonResult | null;
    }[] = frozen
      ? await selectMany<Pick<BroadcastRecipientRow, "userId" | "tenantId" | "result">>(
          db,
          broadcastRecipientsTable,
          { broadcastId: row.id },
          {
            fields: ["userId", "tenantId", "result"],
            orderBy: { col: "id" },
            limit: MAX_RECIPIENT_ROWS,
          },
        )
      : (await resolveAudience(db, row)).recipients.slice(0, MAX_RECIPIENT_ROWS);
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
