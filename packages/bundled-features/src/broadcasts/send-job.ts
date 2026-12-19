import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type JobContext,
  type NotifyResult,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { DeliveryStatus, deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../delivery/index.ts";
import { inactiveTenantIds } from "./audience.ts";
import {
  BROADCAST_HAND_OVER_JOB,
  BROADCAST_TTL_MINUTES,
  BroadcastNotifications,
  BroadcastState,
  broadcastIdempotencyKey,
  broadcastKeyPrefix,
  broadcastSubjectKey,
  RecipientState,
  SEND_BATCH_SIZE,
} from "./constants.ts";
import { mailTextOf } from "./notifications.ts";
import { loadMailPerUser } from "./results.ts";
import { isRunning } from "./rules.ts";
import { isTenantWideHold } from "./skip-reasons.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "./store.ts";
import {
  type BroadcastRecipientRow,
  type BroadcastRow,
  broadcastRecipientsTable,
  broadcastsTable,
} from "./tables.ts";

const systemUser = createSystemUser(SYSTEM_TENANT_ID);

function laterOf(a: Temporal.Instant | null, b: Temporal.Instant | null): Temporal.Instant | null {
  if (a === null) return b;
  if (b === null) return a;
  return Temporal.Instant.compare(a, b) >= 0 ? a : b;
}

function mailHeldBackForTenant(result: NotifyResult): boolean {
  return (
    result.kind === "dispatched" &&
    result.deliveries.some(
      (delivery) =>
        delivery.channel === EMAIL_CHANNEL_NAME &&
        delivery.status === DeliveryStatus.skipped &&
        isTenantWideHold(delivery.error),
    )
  );
}

function appEntryWasGiven(result: NotifyResult): boolean {
  return (
    result.kind === "dispatched" &&
    result.deliveries.some(
      (delivery) =>
        delivery.channel !== EMAIL_CHANNEL_NAME &&
        (delivery.status === DeliveryStatus.sent || delivery.status === DeliveryStatus.queued),
    )
  );
}

function isDue(row: BroadcastRow, now: Temporal.Instant): boolean {
  return row.sendAt === null || Temporal.Instant.compare(row.sendAt, now) <= 0;
}

async function dueBroadcasts(db: TenantDb, now: Temporal.Instant): Promise<BroadcastRow[]> {
  const active = await selectMany<BroadcastRow>(db, broadcastsTable, {
    state: { in: [BroadcastState.approved, BroadcastState.sending] },
  });
  return active.filter((row) => isDue(row, now));
}

// Every minute for the platform. The broadcasts are rows of the system tenant, so this look needs no
// cross-tenant access and leaves no audit entry.
export async function startDueBroadcasts(ctx: JobContext): Promise<void> {
  // skip: no delivery mounted, nobody to hand a message to
  if (!ctx.notify || !ctx.systemDb) return;
  const due = await dueBroadcasts(ctx.systemDb.scopedTo(SYSTEM_TENANT_ID), ctx.tz.now());
  // skip: nothing is being sent, no tenant has work
  if (due.length === 0) return;
  const { jobRunner } = ctx.services;
  if (!jobRunner || !("dispatch" in jobRunner) || typeof jobRunner.dispatch !== "function") {
    throw new InternalError({
      message: "broadcasts: the send job has no job runner to dispatch by",
    });
  }
  await jobRunner.dispatch(BROADCAST_HAND_OVER_JOB, {});
}

function skippedMailCount(
  db: ReturnType<typeof broadcastDb>,
  broadcastId: string,
  userId: string,
): Promise<number> {
  return db.count(deliveryAttemptsTable, {
    idempotencyKey: { startsWith: broadcastKeyPrefix(broadcastId) },
    recipientId: userId,
    channel: EMAIL_CHANNEL_NAME,
    status: DeliveryStatus.skipped,
  });
}

async function handOver(
  io: {
    readonly notify: NonNullable<JobContext["notify"]>;
    readonly log: JobContext["obs"]["log"];
  },
  db: ReturnType<typeof broadcastDb>,
  broadcast: BroadcastRow,
  waiting: readonly BroadcastRecipientRow[],
): Promise<void> {
  for (const recipient of waiting) {
    // Stop must catch the very next person: the state is read again before every hand-over.
    const fresh = await loadBroadcast(db, broadcast.id);
    if (fresh === undefined || !isRunning(fresh) || fresh.round !== broadcast.round) break;
    let result: NotifyResult;
    try {
      result = await io.notify(BroadcastNotifications.message, {
        to: recipient.userId,
        subjectKey: broadcastSubjectKey(broadcast.id, fresh.round),
        idempotencyKey: broadcastIdempotencyKey(
          broadcast.id,
          recipient.userId,
          fresh.round,
          recipient.mailOnly
            ? await skippedMailCount(db, broadcast.id, recipient.userId)
            : undefined,
        ),
        data: { subject: fresh.subject, text: mailTextOf(fresh) },
        ...(recipient.mailOnly && { channels: [EMAIL_CHANNEL_NAME] }),
      });
    } catch (error) {
      // One failing person must not block the rest; the row stays waiting and the next run tries again.
      // Neither the address nor the text goes into the log.
      io.log.warn("broadcast hand-over failed", {
        broadcastId: broadcast.id,
        recipientId: recipient.id,
        errorName: error instanceof Error ? error.name : "unknown",
      });
      continue;
    }
    // A job of the round before a stop and resume must not mark anyone handed over: the resume
    // decided from the attempts who is still missing.
    const current = await loadBroadcast(db, broadcast.id);
    if (current === undefined || current.round !== broadcast.round) break;
    if (mailHeldBackForTenant(result)) {
      // The limit or the stopped channel holds for the whole tenant: the person keeps waiting with
      // the mail only, and the run ends instead of trying everyone else once per minute.
      if (appEntryWasGiven(result) && !recipient.mailOnly) {
        await db.updateMany(broadcastRecipientsTable, { mailOnly: true }, { id: recipient.id });
      }
      break;
    }
    await db.updateMany(
      broadcastRecipientsTable,
      { state: RecipientState.handedOver },
      { id: recipient.id },
    );
  }
}

// One run per tenant and minute while a broadcast is being sent: hands that tenant's waiting people to the delivery, so each
// mail is queued, checked and withdrawn inside the tenant the person belongs to.
export async function sendBroadcasts(ctx: JobContext): Promise<void> {
  // skip: no delivery mounted, nobody to hand a message to
  if (!ctx.notify || !ctx.systemDb) return;
  const db = broadcastDb({ systemDb: ctx.systemDb });
  const tenantId = ctx.systemUser.tenantId;
  for (const broadcast of await dueBroadcasts(db, ctx.tz.now())) {
    const waiting = await selectMany<BroadcastRecipientRow>(
      db,
      broadcastRecipientsTable,
      { broadcastId: broadcast.id, tenantId, state: RecipientState.waiting },
      { limit: SEND_BATCH_SIZE, orderBy: { col: "id" } },
    );
    if (waiting.length > 0 && broadcast.state === BroadcastState.approved) {
      const started = await broadcastExecutor.update(
        {
          id: broadcast.id,
          version: broadcast.version,
          changes: { state: BroadcastState.sending },
        },
        systemUser,
        db,
      );
      // skip: a concurrent change (stop, another tenant's run) won; the next minute re-reads
      if (!started.isSuccess) continue;
    }
    await handOver({ notify: ctx.notify, log: ctx.obs.log }, db, broadcast, waiting);
    await finishWhenNothingIsOpen(db, broadcast.id);
  }
}

// The channel can be stopped after the hand-over, and a crash can hide that the limit held a mail
// back: whoever was handed over but whose mail only did not go out yet waits again for the mail.
async function reopenHeldBackMails(
  db: ReturnType<typeof broadcastDb>,
  broadcastId: string,
): Promise<boolean> {
  const handedOver = await selectMany<Pick<BroadcastRecipientRow, "id" | "userId" | "tenantId">>(
    db,
    broadcastRecipientsTable,
    { broadcastId, state: RecipientState.handedOver, result: null },
    { fields: ["id", "userId", "tenantId"] },
  );
  if (handedOver.length === 0) return false;
  const mailByUser = await loadMailPerUser(db, broadcastId, {
    tenantId: { in: [...new Set(handedOver.map((person) => person.tenantId))] },
  });
  const ids = handedOver
    .filter((person) => {
      const mail = mailByUser.get(person.userId);
      return mail?.status === DeliveryStatus.skipped && isTenantWideHold(mail.error);
    })
    .map((person) => person.id);
  if (ids.length === 0) return false;
  await db.updateMany(
    broadcastRecipientsTable,
    { state: RecipientState.waiting, mailOnly: true },
    { id: { in: ids } },
  );
  return true;
}

// "Done" means nobody is waiting and no mail is still in the delivery queue; before that a stop
// still has something to catch. The lifetime of the message ends it in any case.
async function finishWhenNothingIsOpen(
  db: ReturnType<typeof broadcastDb>,
  broadcastId: string,
): Promise<void> {
  const row = await loadBroadcast(db, broadcastId);
  if (row === undefined || !isRunning(row)) return;
  // The lifetime counts from when the sending could start: a date in the past (or none) means right after approval.
  // A resume starts the lifetime again, otherwise a message resumed after its 14 days ends after one batch.
  const startedAt = laterOf(laterOf(row.sendAt, row.approvedAt), row.resumedAt);
  const expired =
    startedAt !== null &&
    Temporal.Instant.compare(
      Temporal.Now.instant(),
      startedAt.add({ minutes: BROADCAST_TTL_MINUTES }),
    ) >= 0;
  if (!expired) {
    const waiting = await db.count(broadcastRecipientsTable, {
      broadcastId,
      state: RecipientState.waiting,
    });
    const closed = await inactiveTenantIds(db);
    const waitingInClosed =
      closed.length === 0
        ? 0
        : await db.count(broadcastRecipientsTable, {
            broadcastId,
            state: RecipientState.waiting,
            tenantId: { in: closed },
          });
    if (waiting - waitingInClosed > 0) return;
    const onTheWay = await db.count(deliveryAttemptsTable, {
      idempotencyKey: { startsWith: broadcastKeyPrefix(broadcastId) },
      channel: EMAIL_CHANNEL_NAME,
      status: DeliveryStatus.queued,
    });
    if (onTheWay > 0) return;
    if (await reopenHeldBackMails(db, broadcastId)) return;
  }
  // A failed update means a stop got in between; the stop wins and the next run does not touch it.
  await broadcastExecutor.update(
    { id: row.id, version: row.version, changes: { state: BroadcastState.done } },
    systemUser,
    db,
  );
}
