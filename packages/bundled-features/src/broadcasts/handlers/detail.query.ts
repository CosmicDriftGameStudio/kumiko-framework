import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { loadTenantNames } from "../../delivery/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { chosenTenantIdsOf, resolveAudience } from "../audience.ts";
import {
  BroadcastReach,
  BroadcastScope,
  BroadcastState,
  type BroadcastStateValue,
} from "../constants.ts";
import { mailTextOf } from "../notifications.ts";
import { loadResults } from "../results.ts";
import { isEditable, isOwnText, isRunning } from "../rules.ts";
import { broadcastDb, listApproverIds, loadBroadcast } from "../store.ts";
import { type BroadcastRow, broadcastRecipientsTable } from "../tables.ts";
import {
  excludedSentence,
  moment,
  parseExcluded,
  resultColumnText,
  type Text,
  textOf,
} from "./query-text.ts";
import { operator } from "./shared.ts";

// The card shows the headline, not the roster: the full list is one click away.
const MAX_TENANT_NAMES = 10;

function tenantsSentence(
  scope: string,
  reachedTenantIds: readonly string[],
  tenantNames: ReadonlyMap<string, string>,
  text: Text,
  locale: string,
): string {
  const ids = [...new Set(reachedTenantIds)];
  if (scope === BroadcastScope.all) {
    return text("broadcasts.tenants.all", { n: ids.length.toLocaleString(locale) });
  }
  const names = ids.map((id) => tenantNames.get(id) ?? id);
  const more = names.length - MAX_TENANT_NAMES;
  return more > 0
    ? `${names.slice(0, MAX_TENANT_NAMES).join(", ")} ${text("broadcasts.tenants.more", { n: more.toLocaleString(locale) })}`
    : names.join(", ");
}

async function reachOf(db: TenantDb, row: BroadcastRow) {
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
  return { frozen, countNow, excluded, reachedTenantIds };
}

function actorNames(db: TenantDb, row: BroadcastRow): Promise<ReadonlyMap<string, string>> {
  const userIds = [
    row.writtenByUserId,
    row.lastChangedByUserId,
    row.submittedByUserId,
    row.approvedByUserId,
    row.stoppedByUserId,
    row.resumedByUserId,
    row.rejectedByUserId,
    row.approvalWithdrawnByUserId,
    row.cancelledByUserId,
  ].filter((id): id is string => id !== null);
  return resolveUserDisplayNames(db, [...new Set(userIds)]);
}

const MAX_NOTIFIED_NAMES = 5;

async function notifiedSentence(
  db: TenantDb,
  state: BroadcastStateValue,
  approverIds: readonly string[],
  text: Text,
  locale: string,
): Promise<string> {
  if (state !== BroadcastState.inReview || approverIds.length === 0) return "";
  const shown = approverIds.slice(0, MAX_NOTIFIED_NAMES);
  const names = await resolveUserDisplayNames(db, shown);
  const list = shown.map((id) => names.get(id) ?? "?").join(", ");
  const more = approverIds.length - shown.length;
  return more > 0
    ? `${list} ${text("broadcasts.tenants.more", { n: more.toLocaleString(locale) })}`
    : list;
}

function stateFlags(state: BroadcastStateValue) {
  return {
    isDraft: state === BroadcastState.draft,
    isInReview: state === BroadcastState.inReview,
    isApproved: state === BroadcastState.approved,
    isRunning: isRunning({ state }),
    isStopped: state === BroadcastState.stopped,
    isEditable: isEditable({ state }),
  };
}

type Zone = { readonly locale: string; readonly tz: { readonly user: string } };

function actorTexts(row: BroadcastRow, names: ReadonlyMap<string, string>, text: Text, zone: Zone) {
  const who = (id: string | null, at: Temporal.Instant | null): string =>
    id === null || at === null
      ? ""
      : text("broadcasts.who.at", {
          name: names.get(id) ?? "?",
          when: moment(at, zone.tz.user, zone.locale),
        });
  return {
    writtenText: who(row.writtenByUserId, row.insertedAt),
    submittedText: who(row.submittedByUserId, row.submittedAt),
    approvedText: who(row.approvedByUserId, row.approvedAt),
    stoppedText: who(row.stoppedByUserId, row.stoppedAt),
    resumedText: who(row.resumedByUserId, row.resumedAt),
    rejectedText: who(row.rejectedByUserId, row.rejectedAt),
    withdrawnText: who(row.approvalWithdrawnByUserId, row.approvalWithdrawnAt),
    cancelledText: who(row.cancelledByUserId, row.cancelledAt),
  };
}

function approvalFields(
  state: BroadcastStateValue,
  own: boolean,
  otherApprovers: number,
  text: Text,
) {
  const inReview = state === BroadcastState.inReview;
  return {
    canApprove: inReview && !own,
    // The author sees why the button is not there instead of a missing button.
    approveBlockedText: inReview && own ? text("broadcasts.approve.blocked") : "",
    needsSecondAdmin: otherApprovers === 0,
    secondAdminNote:
      otherApprovers === 0 && state === BroadcastState.draft
        ? text("broadcasts.submit.needsSecondAdmin")
        : "",
  };
}

function contentFields(row: BroadcastRow, state: BroadcastStateValue, text: Text, zone: Zone) {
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
        : moment(row.sendAt, zone.tz.user, zone.locale),
    reachText: text(
      row.reach === BroadcastReach.leaders
        ? "broadcasts.reach.leaders"
        : "broadcasts.reach.allMembers",
    ),
  };
}

// What the card says about a stop: why, how far it got and what can be done now.
function stoppedFields(row: BroadcastRow, resultText: string, text: Text) {
  const stopped = row.state === BroadcastState.stopped;
  return {
    // A stop without an operator is the send job's own, after mails that failed.
    stopReason:
      stopped && row.stoppedByUserId === null
        ? text("broadcasts.stopped.mailFailed")
        : (row.stopReason ?? ""),
    // Who stopped it reads the sums next to the reason, not at the bottom of the page.
    stoppedResultText: stopped ? resultText : "",
    nextStepText: stopped ? text("broadcasts.stopped.next") : "",
  };
}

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
    const { frozen, countNow, excluded, reachedTenantIds } = await reachOf(db, row);
    const tenantIds = [
      ...new Set([...excluded.map((group) => group.tenantId), ...reachedTenantIds]),
    ];
    const tenantNames = await loadTenantNames(db, tenantIds);
    const names = await actorNames(db, row);
    const results =
      row.state === BroadcastState.draft || row.state === BroadcastState.inReview
        ? undefined
        : await loadResults(db, row);
    const others = await listApproverIds(db, row, row.submittedByUserId ?? ctx.user.id);
    const state: BroadcastStateValue = row.state;
    const own = isOwnText(row, ctx.user.id);
    const resultText = resultColumnText(row, results, text, ctx.locale);
    return {
      ...contentFields(row, state, text, ctx),
      countNow,
      countText: text(frozen ? "broadcasts.count.frozen" : "broadcasts.count.now", {
        n: n(countNow),
      }),
      tenantsText: tenantsSentence(row.scope, reachedTenantIds, tenantNames, text, ctx.locale),
      excludedText: excludedSentence(excluded, tenantNames, text),
      ...actorTexts(row, names, text, ctx),
      rejectionNote: row.rejectionNote ?? "",
      resultText,
      ...stoppedFields(row, resultText, text),
      sums: results?.sums ?? null,
      ...stateFlags(state),
      hasResults: results !== undefined,
      ...approvalFields(state, own, others.length, text),
      approveConfirm: text("broadcasts.approve.confirm", {
        n: n(countNow),
        when:
          row.sendAt === null || Temporal.Instant.compare(row.sendAt, Temporal.Now.instant()) <= 0
            ? text("broadcasts.when.now")
            : moment(row.sendAt, ctx.tz.user, ctx.locale),
      }),
      stopConfirm: text("broadcasts.stop.confirm"),
      notifiedText: await notifiedSentence(db, state, others, text, ctx.locale),
      versionText: isEditable(row) ? "" : text("broadcasts.version.frozen"),
    };
  },
});
