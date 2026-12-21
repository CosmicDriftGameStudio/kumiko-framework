import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { DeliveryStatus, deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../../delivery/index.ts";
import { chunksOf } from "../chunks.ts";
import { BroadcastState, broadcastKeyPrefix, RecipientState } from "../constants.ts";
import { isReturnedMail, skipMeaningOf } from "../skip-reasons.ts";
import { broadcastDb, broadcastExecutor } from "../store.ts";
import { type BroadcastRecipientRow, broadcastRecipientsTable } from "../tables.ts";

import { hidden, openBroadcast, operator, seen } from "./shared.ts";

type AttemptRow = {
  readonly recipientId: string | null;
  readonly channel: string;
  readonly status: string;
  readonly error: string | null;
};

type AttemptSummary = { mailFinal: boolean; mailOptedOut: boolean; any: boolean };

function summarizeAttempts(attempts: readonly AttemptRow[]): Map<string, AttemptSummary> {
  const byUser = new Map<string, AttemptSummary>();
  for (const attempt of attempts) {
    if (attempt.recipientId === null) continue;
    const entry = byUser.get(attempt.recipientId) ?? {
      mailFinal: false,
      mailOptedOut: false,
      any: false,
    };
    entry.any = true;
    if (attempt.channel === EMAIL_CHANNEL_NAME) {
      if (attempt.status === DeliveryStatus.sent || isReturnedMail(attempt.status, attempt.error))
        entry.mailFinal = true;
      if (attempt.status === DeliveryStatus.skipped && skipMeaningOf(attempt.error) === "final")
        entry.mailOptedOut = true;
    }
    byUser.set(attempt.recipientId, entry);
  }
  return byUser;
}

type SendListEntry = Pick<
  BroadcastRecipientRow,
  "id" | "userId" | "tenantId" | "state" | "mailOnly" | "result"
>;

type NextTurn = Pick<BroadcastRecipientRow, "state" | "mailOnly">;

const MAIL_SETTLED: NextTurn = { state: RecipientState.handedOver, mailOnly: false };
const MAIL_MISSING: NextTurn = { state: RecipientState.waiting, mailOnly: true };
const NOTHING_YET: NextTurn = { state: RecipientState.waiting, mailOnly: false };

// Someone with any attempt already has the app entry; only the mail is missing.
function nextTurnOf(summary: AttemptSummary | undefined): NextTurn {
  if (summary === undefined) return NOTHING_YET;
  return summary.mailFinal || summary.mailOptedOut ? MAIL_SETTLED : MAIL_MISSING;
}

// Every person is classified again, not only the handed-over ones: a crash between the hand-over
// and saving the state leaves a waiting row whose app entry and mail already exist.
// A person who deleted their account has a frozen result and a random id; nothing to send.
async function reclassify(
  db: TenantDb,
  people: readonly SendListEntry[],
  byUser: ReadonlyMap<string, AttemptSummary>,
): Promise<void> {
  for (const next of [MAIL_SETTLED, MAIL_MISSING, NOTHING_YET]) {
    const ids = people
      .filter((p) => p.result === null && nextTurnOf(byUser.get(p.userId)) === next)
      .filter((p) => p.state !== next.state || p.mailOnly !== next.mailOnly)
      .map((p) => p.id);
    for (const chunk of chunksOf(ids)) {
      await db.updateMany(broadcastRecipientsTable, next, { id: chunk });
    }
  }
}

export const resumeBroadcastWrite = defineWriteHandler({
  name: "resume",
  schema: seen,
  access: operator,
  agent: hidden,
  description:
    "Continues a stopped broadcast in a new round. Whoever got no mail yet is handed over again, nobody gets a mail or an app entry twice, and someone who switched mail off is left alone.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await openBroadcast(db, event.payload.id, {
      allows: (broadcast) => broadcast.state === BroadcastState.stopped,
      version: event.payload.version,
    });
    if ("isSuccess" in row) return row;
    const people = await selectMany<SendListEntry>(
      db,
      broadcastRecipientsTable,
      { broadcastId: row.id },
      { fields: ["id", "userId", "tenantId", "state", "mailOnly", "result"] },
    );
    const attempts = await selectMany<AttemptRow>(
      db,
      deliveryAttemptsTable,
      {
        tenantId: [...new Set(people.map((person) => person.tenantId))],
        idempotencyKey: { startsWith: broadcastKeyPrefix(row.id) },
      },
      { fields: ["recipientId", "channel", "status", "error"] },
    );
    const byUser = summarizeAttempts(attempts);
    await reclassify(db, people, byUser);
    const resumed = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          state: BroadcastState.sending,
          round: row.round + 1,
          stopReason: null,
          stoppedByUserId: null,
          stoppedAt: null,
          resumedAt: Temporal.Now.instant(),
          resumedByUserId: event.user.id,
        },
      },
      event.user,
      db,
    );
    if (!resumed.isSuccess) return resumed;
    return { isSuccess: true, data: { id: row.id } };
  },
});
