import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { DeliveryStatus, EMAIL_CHANNEL_NAME } from "../../delivery/constants.ts";
import { recordWithdrawal } from "../../delivery/delivery-withdrawal.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import {
  BroadcastErrors,
  BroadcastState,
  broadcastKeyPrefix,
  broadcastSubjectKey,
  RecipientState,
  WITHDRAWN_ERROR,
} from "../constants.ts";
import { failBroadcast, isRunning } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";
import { broadcastRecipientsTable } from "../tables.ts";

const systemUser = createSystemUser(SYSTEM_TENANT_ID);
const operator = { roles: access.systemAdmin };
const hidden = { expose: false, risk: "high" } as const;
const seen = z.object({ id: z.string().uuid(), version: z.number().int() });

// A concurrent change by the send job (first activity, done) moves the version under the stop.
const STOP_ATTEMPTS = 5;

export const stopBroadcastWrite = defineWriteHandler({
  name: "stop",
  schema: z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(300) }),
  access: operator,
  agent: hidden,
  description:
    "Stops a broadcast at once, in every tenant: what is already queued for it is dropped before sending and nothing more is handed over. App entries that already exist stay.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const first = await loadBroadcast(db, event.payload.id);
    if (first === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (!isRunning(first)) return failBroadcast(BroadcastErrors.wrongState);
    // Withdrawal first: from here on no mail of this round goes out, whatever the job reads next.
    // Only this feature writes a broadcast withdrawal, and only on the platform tenant: the
    // delivery checks it for every tenant. The channel's own withdraw is left out so the in-app entries stay.
    const withdrawn = await recordWithdrawal(
      db,
      SYSTEM_TENANT_ID,
      broadcastSubjectKey(first.id, first.round),
    );
    if (!withdrawn.isSuccess) return withdrawn;
    for (let attempt = 0; attempt < STOP_ATTEMPTS; attempt++) {
      const row = await loadBroadcast(db, event.payload.id);
      if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
      if (!isRunning(row)) return failBroadcast(BroadcastErrors.wrongState);
      const stopped = await broadcastExecutor.update(
        {
          id: row.id,
          version: row.version,
          changes: {
            state: BroadcastState.stopped,
            stoppedByUserId: event.user.id,
            stoppedAt: Temporal.Now.instant(),
            stopReason: event.payload.reason,
          },
        },
        systemUser,
        db,
      );
      if (stopped.isSuccess) return { isSuccess: true, data: { id: row.id } };
      if (stopped.error.code !== VERSION_CONFLICT_CODE) return stopped;
    }
    return failBroadcast(BroadcastErrors.versionChanged);
  },
});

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

export const cancelBroadcastWrite = defineWriteHandler({
  name: "cancel",
  schema: seen,
  access: operator,
  agent: hidden,
  description: "Ends a stopped or approved broadcast for good; it cannot be resumed afterwards.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (row.state !== BroadcastState.stopped && row.state !== BroadcastState.approved) {
      return failBroadcast(BroadcastErrors.wrongState);
    }
    if (row.version !== event.payload.version) return failBroadcast(BroadcastErrors.versionChanged);
    const cancelled = await broadcastExecutor.update(
      {
        id: row.id,
        version: row.version,
        changes: {
          state: BroadcastState.cancelled,
          cancelledByUserId: event.user.id,
          cancelledAt: Temporal.Now.instant(),
        },
      },
      systemUser,
      db,
    );
    if (!cancelled.isSuccess) return cancelled;
    return { isSuccess: true, data: { id: row.id } };
  },
});
