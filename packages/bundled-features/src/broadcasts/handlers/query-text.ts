import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { type ExcludedGroup, ExcludedReason } from "../audience.ts";
import { BroadcastState } from "../constants.ts";
import type { BroadcastResults } from "../results.ts";
import { isEnded } from "../rules.ts";
import type { BroadcastRow } from "../tables.ts";

// One page: the result of each row reads its recipients and delivery attempts.
export const MAX_ROWS = 25;
export const MAX_RECIPIENT_ROWS = 500;

export type Text = (key: string, params?: Record<string, string>) => string;

export function textOf(ctx: {
  registry: Parameters<typeof createDeclaredI18n>[0];
  locale: string;
}): Text {
  const i18n = createDeclaredI18n(ctx.registry);
  return (key, params) => i18n.t(key, ctx.locale, params);
}

export function moment(instant: Temporal.Instant, zone: string, locale: string): string {
  return instant.toZonedDateTimeISO(zone).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

// A stopped or cancelled message always names both numbers, so "nothing went out" reads as a fact.
export function resultSentence(
  results: BroadcastResults,
  text: Text,
  locale: string,
  ended: boolean,
): string {
  const n = (value: number) => value.toLocaleString(locale);
  const { sums } = results;
  const parts: string[] = [];
  if (sums.sent > 0 || ended) parts.push(text("broadcasts.result.sent", { n: n(sums.sent) }));
  if (sums.bounced > 0) parts.push(text("broadcasts.result.bounced", { n: n(sums.bounced) }));
  if (sums["only-app"] > 0)
    parts.push(text("broadcasts.result.onlyApp", { n: n(sums["only-app"]) }));
  const open = sums.waiting + sums["on-the-way"];
  if (open > 0) parts.push(text("broadcasts.result.open", { n: n(open) }));
  if (sums.stopped > 0 || ended)
    parts.push(text("broadcasts.result.stopped", { n: n(sums.stopped) }));
  if (sums["not-reached"] > 0)
    parts.push(text("broadcasts.result.notReached", { n: n(sums["not-reached"]) }));
  return parts.length > 0 ? parts.join(", ") : text("broadcasts.result.none");
}

export function resultColumnText(
  row: Pick<BroadcastRow, "state" | "rejectionNote">,
  results: BroadcastResults | undefined,
  text: Text,
  locale: string,
): string {
  if (results !== undefined) return resultSentence(results, text, locale, isEnded(row));
  const rejected = row.state === BroadcastState.draft && (row.rejectionNote ?? "") !== "";
  return text(rejected ? "broadcasts.result.rejected" : "broadcasts.result.none");
}

export function excludedSentence(
  groups: readonly ExcludedGroup[],
  names: ReadonlyMap<string, string>,
  text: Text,
): string {
  return groups
    .filter((group) => group.count > 0)
    .map((group) =>
      text(`broadcasts.excluded.${group.reason}`, {
        n: String(group.count),
        name: names.get(group.tenantId) ?? group.tenantId,
      }),
    )
    .join("\n");
}

const excludedGroupsSchema = z.array(
  z.object({
    tenantId: z.string(),
    reason: z.enum([ExcludedReason.inactiveTenant, ExcludedReason.personDeleted]),
    count: z.number(),
  }),
);

export function parseExcluded(row: Pick<BroadcastRow, "excludedJson">): ExcludedGroup[] {
  if (row.excludedJson === null) return [];
  return excludedGroupsSchema.parse(parseJsonSafe<unknown>(row.excludedJson, []));
}

export const listFilter = z.strictObject({
  field: z.literal("state"),
  op: z.literal("in"),
  value: z.array(z.string().min(1).max(32)).max(10),
});
