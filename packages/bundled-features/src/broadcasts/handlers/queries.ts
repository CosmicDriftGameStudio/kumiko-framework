import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { loadTenantNames } from "../../delivery/tenant-names.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import {
  chosenTenantIdsOf,
  type ExcludedGroup,
  ExcludedReason,
  resolveAudience,
} from "../audience.ts";
import {
  BroadcastReach,
  BroadcastScope,
  BroadcastState,
  type BroadcastStateValue,
} from "../constants.ts";
import { mailTextOf } from "../notifications.ts";
import { type BroadcastResults, loadResults, type PersonResult } from "../results.ts";
import { isOwnText } from "../rules.ts";
import { broadcastDb, listApproverIds, loadBroadcast } from "../store.ts";
import { type BroadcastRow, broadcastRecipientsTable, broadcastsTable } from "../tables.ts";

const operator = { roles: access.systemAdmin };
// One page: the result of each row reads its recipients and delivery attempts.
const MAX_ROWS = 25;
const MAX_RECIPIENT_ROWS = 500;

type Text = (key: string, params?: Record<string, string>) => string;

function textOf(ctx: { registry: Parameters<typeof createDeclaredI18n>[0]; locale: string }): Text {
  const i18n = createDeclaredI18n(ctx.registry);
  return (key, params) => i18n.t(key, ctx.locale, params);
}

function moment(instant: Temporal.Instant, zone: string, locale: string): string {
  return instant.toZonedDateTimeISO(zone).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function resultSentence(results: BroadcastResults, text: Text, locale: string): string {
  const n = (value: number) => value.toLocaleString(locale);
  const { sums } = results;
  const parts: string[] = [];
  if (sums.sent > 0) parts.push(text("broadcasts.result.sent", { n: n(sums.sent) }));
  if (sums.bounced > 0) parts.push(text("broadcasts.result.bounced", { n: n(sums.bounced) }));
  if (sums["only-app"] > 0)
    parts.push(text("broadcasts.result.onlyApp", { n: n(sums["only-app"]) }));
  const open = sums.waiting + sums["on-the-way"];
  if (open > 0) parts.push(text("broadcasts.result.open", { n: n(open) }));
  if (sums.stopped > 0) parts.push(text("broadcasts.result.stopped", { n: n(sums.stopped) }));
  if (sums["not-reached"] > 0)
    parts.push(text("broadcasts.result.notReached", { n: n(sums["not-reached"]) }));
  return parts.join(", ");
}

function excludedSentence(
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

function parseExcluded(row: Pick<BroadcastRow, "excludedJson">): ExcludedGroup[] {
  if (row.excludedJson === null) return [];
  return excludedGroupsSchema.parse(parseJsonSafe<unknown>(row.excludedJson, []));
}

const listFilter = z.strictObject({
  field: z.literal("state"),
  op: z.literal("in"),
  value: z.array(z.string().min(1).max(32)).max(10),
});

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

export const broadcastDetailQuery = defineQueryHandler({
  name: "detail",
  schema: z.object({ id: z.string().uuid() }),
  access: operator,
  agent: { expose: false },
  description:
    "One broadcast in full: the text as sent, who it reaches (counted now while open, as frozen after approval), who wrote, approved and stopped it, and the result.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = broadcastDb(ctx);
    const text = textOf(ctx);
    const row = await loadBroadcast(db, query.payload.id);
    if (row === undefined) return { notFound: true };
    const n = (value: number) => value.toLocaleString(ctx.locale);
    const frozen = row.recipientCount !== null;
    const audience = frozen ? undefined : await resolveAudience(db, row);
    const countNow = row.recipientCount ?? audience?.recipients.length ?? 0;
    const excluded = frozen ? parseExcluded(row) : [...(audience?.excluded ?? [])];
    // Frozen: the list comes from the frozen recipients, not from a fresh count.
    const reachedTenantIds = frozen
      ? [
          ...new Set(
            (
              await selectMany<{ readonly tenantId: string }>(
                db,
                broadcastRecipientsTable,
                { broadcastId: row.id },
                { fields: ["tenantId"] },
              )
            ).map((person) => person.tenantId),
          ),
        ]
      : (audience?.reachedTenantIds ?? []);
    const tenantIds = [
      ...new Set([...excluded.map((group) => group.tenantId), ...reachedTenantIds]),
    ];
    const tenantNames = await loadTenantNames(db, tenantIds);
    const userIds = [
      row.writtenByUserId,
      row.lastChangedByUserId,
      row.submittedByUserId,
      row.approvedByUserId,
      row.stoppedByUserId,
      row.cancelledByUserId,
    ].filter((id): id is string => id !== null);
    const names = await resolveUserDisplayNames(db, [...new Set(userIds)]);
    const who = (id: string | null, at: Temporal.Instant | null, key: string): string =>
      id === null || at === null
        ? ""
        : text(key, { name: names.get(id) ?? "?", when: moment(at, ctx.tz.user, ctx.locale) });
    const results =
      row.state === BroadcastState.draft || row.state === BroadcastState.inReview
        ? undefined
        : await loadResults(db, row);
    const others = await listApproverIds(db, row, row.submittedByUserId ?? ctx.user.id);
    const state: BroadcastStateValue = row.state;
    const own = isOwnText(row, ctx.user.id);
    const stoppedSums = results === undefined ? "" : resultSentence(results, text, ctx.locale);
    return {
      id: row.id,
      version: row.version,
      state,
      subject: row.subject,
      text: row.text,
      linkUrl: row.linkUrl ?? "",
      linkLabel: row.linkLabel ?? "",
      scope: row.scope,
      chosenTenantIds: chosenTenantIdsOf(row),
      reach: row.reach,
      sendAt: row.sendAt === null ? null : row.sendAt.toString(),
      previewText: mailTextOf(row),
      whenText:
        row.sendAt === null
          ? text("broadcasts.when.afterApproval")
          : moment(row.sendAt, ctx.tz.user, ctx.locale),
      reachText: text(
        row.reach === BroadcastReach.leaders
          ? "broadcasts.reach.leaders"
          : "broadcasts.reach.allMembers",
      ),
      countNow,
      countText: text(frozen ? "broadcasts.count.frozen" : "broadcasts.count.now", {
        n: n(countNow),
      }),
      tenantsText: [...new Set(reachedTenantIds)].map((id) => tenantNames.get(id) ?? id).join("\n"),
      excludedText: excludedSentence(excluded, tenantNames, text),
      writtenText: who(row.writtenByUserId, row.insertedAt, "broadcasts.who.written"),
      submittedText: who(row.submittedByUserId, row.submittedAt, "broadcasts.who.submitted"),
      approvedText: who(row.approvedByUserId, row.approvedAt, "broadcasts.who.approved"),
      stoppedText: who(row.stoppedByUserId, row.stoppedAt, "broadcasts.who.stopped"),
      cancelledText: who(row.cancelledByUserId, row.cancelledAt, "broadcasts.who.cancelled"),
      stopReason: row.stopReason ?? "",
      rejectionNote: row.rejectionNote ?? "",
      resultText: stoppedSums,
      sums: results?.sums ?? null,
      isDraft: state === BroadcastState.draft,
      isInReview: state === BroadcastState.inReview,
      isApproved: state === BroadcastState.approved,
      isRunning: state === BroadcastState.approved || state === BroadcastState.sending,
      isStopped: state === BroadcastState.stopped,
      isEditable:
        state === BroadcastState.draft ||
        state === BroadcastState.inReview ||
        state === BroadcastState.approved,
      hasResults: results !== undefined,
      canApprove: state === BroadcastState.inReview && !own,
      // The author sees why the button is not there instead of a missing button.
      approveBlockedText:
        state === BroadcastState.inReview && own ? text("broadcasts.approve.blocked") : "",
      needsSecondAdmin: others.length === 0,
      secondAdminNote:
        others.length === 0 && state === BroadcastState.draft
          ? text("broadcasts.submit.needsSecondAdmin")
          : "",
      approveConfirm: text("broadcasts.approve.confirm", {
        n: n(countNow),
        when:
          row.sendAt === null
            ? text("broadcasts.when.now")
            : moment(row.sendAt, ctx.tz.user, ctx.locale),
      }),
      stopConfirm: text("broadcasts.stop.confirm"),
    };
  },
});

export const broadcastRecipientsQuery = defineQueryHandler({
  name: "recipients",
  schema: z.object({ id: z.string().uuid() }),
  access: operator,
  agent: { expose: false },
  description:
    "Lists the people of a frozen broadcast with what became of each message, the first 500.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = broadcastDb(ctx);
    const text = textOf(ctx);
    const row = await loadBroadcast(db, query.payload.id);
    if (row === undefined) return { rows: [] };
    const people = await selectMany<{ readonly userId: string; readonly tenantId: string }>(
      db,
      broadcastRecipientsTable,
      { broadcastId: row.id },
      { fields: ["userId", "tenantId"], orderBy: { col: "id" }, limit: MAX_RECIPIENT_ROWS },
    );
    const results = await loadResults(db, row);
    const names = await resolveUserDisplayNames(
      db,
      people.map((p) => p.userId),
    );
    const tenantNames = await loadTenantNames(
      db,
      people.map((p) => p.tenantId),
    );
    const label = (result: PersonResult | undefined): string =>
      text(`broadcasts.person.${result ?? "waiting"}`);
    return {
      rows: people.map((p) => ({
        id: p.userId,
        name: names.get(p.userId) ?? "?",
        tenantName: tenantNames.get(p.tenantId) ?? p.tenantId,
        resultText: label(results.perUser.get(p.userId)),
      })),
    };
  },
});

export const tenantOptionsQuery = defineQueryHandler({
  name: "tenant-options",
  schema: z.object({}),
  access: operator,
  agent: { expose: false },
  description: "Lists the tenants to pick from when a broadcast goes to chosen ones only.",
  systemScope: true,
  handler: async (_query, ctx) => {
    const db = broadcastDb(ctx);
    const all = await selectMany<{ readonly id: string }>(db, tenantTable, {}, { fields: ["id"] });
    const tenants = await loadTenantNames(
      db,
      all.map((t) => t.id).filter((id) => id !== SYSTEM_TENANT_ID),
    );
    return {
      rows: [...tenants]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  },
});
