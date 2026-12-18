import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { DeliveryStatus, deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../../delivery/index.ts";
import {
  BroadcastErrors,
  BroadcastState,
  broadcastKeyPrefix,
  RecipientState,
  WITHDRAWN_ERROR,
} from "../constants.ts";
import { failBroadcast } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

import { hidden, operator, seen, systemUser } from "./shared.ts";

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
      if (attempt.status === DeliveryStatus.sent || attempt.status === DeliveryStatus.failed)
        entry.mailFinal = true;
      if (attempt.status === DeliveryStatus.skipped && attempt.error !== WITHDRAWN_ERROR)
        entry.mailOptedOut = true;
    }
    byUser.set(attempt.recipientId, entry);
  }
  return byUser;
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
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.stopped) return failBroadcast(BroadcastErrors.wrongState);
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const attempts = await selectMany<AttemptRow>(
      db,
      deliveryAttemptsTable,
      { idempotencyKey: { startsWith: broadcastKeyPrefix(row.id) } },
      { fields: ["recipientId", "channel", "status", "error"] },
    );
    const byUser = summarizeAttempts(attempts);
    const handedOver = await selectMany<{ readonly id: string; readonly userId: string }>(
      db,
      broadcastRecipientsTable,
      { broadcastId: row.id, state: RecipientState.handedOver },
      { fields: ["id", "userId"] },
    );
    const unfinished = handedOver.filter((r) => {
      const entry = byUser.get(r.userId);
      return entry === undefined || (!entry.mailFinal && !entry.mailOptedOut);
    });
    // Someone with any attempt already has the app entry; only the mail is missing.
    const mailOnlyIds = unfinished
      .filter((r) => byUser.get(r.userId)?.any === true)
      .map((r) => r.id);
    const freshIds = unfinished.filter((r) => byUser.get(r.userId) === undefined).map((r) => r.id);
    if (mailOnlyIds.length > 0) {
      await db.updateMany(
        broadcastRecipientsTable,
        { state: RecipientState.waiting, mailOnly: true },
        { id: { in: mailOnlyIds } },
      );
    }
    if (freshIds.length > 0) {
      await db.updateMany(
        broadcastRecipientsTable,
        { state: RecipientState.waiting, mailOnly: false },
        { id: { in: freshIds } },
      );
    }
    const resumed = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: { state: BroadcastState.sending, round: row.round + 1, stopReason: null },
      },
      systemUser,
      db,
    );
    if (!resumed.isSuccess) return resumed;
    return { isSuccess: true, data: { id: row.id } };
  },
});
