import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type JobContext,
  type NotifyResult,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  DeliveryStatus,
  deliveryAttemptsTable,
  EMAIL_CHANNEL_NAME,
  isDeliveryChannelStopped,
} from "../delivery/index.ts";
import { inactiveTenantIds } from "./audience.ts";
import { chunksOf } from "./chunks.ts";
import {
  BROADCAST_HAND_OVER_JOB,
  BROADCAST_TTL_MINUTES,
  BroadcastNotifications,
  BroadcastState,
  broadcastIdempotencyKey,
  broadcastKeyPrefix,
  broadcastSubjectKey,
  HOURLY_LIMIT_WAIT_MINUTES,
  RecipientState,
  SEND_BATCH_SIZE,
} from "./constants.ts";
import { mailTextOf } from "./notifications.ts";
import { loadMailPerUser } from "./results.ts";
import { isRunning } from "./rules.ts";
import { isReturnedMail, isTenantWideHold } from "./skip-reasons.ts";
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

function hitHourlyLimit(result: NotifyResult): boolean {
  return (
    result.kind === "dispatched" &&
    result.deliveries.some(
      (delivery) => delivery.channel === EMAIL_CHANNEL_NAME && delivery.error === "rate_limited",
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

// Every minute for the platform. The broadcasts are rows of the system tenant, so an idle minute needs
// no cross-tenant access and leaves no audit entry. The end of a broadcast is checked here, once for the
// platform: in the tenant jobs it read the delivery log once per tenant and minute.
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
  const db = broadcastDb({ systemDb: ctx.systemDb });
  for (const broadcast of due) await finishWhenNothingIsOpen(db, broadcast.id);
}

function skippedMailCount(
  db: ReturnType<typeof broadcastDb>,
  broadcastId: string,
  { userId, tenantId }: Pick<BroadcastRecipientRow, "userId" | "tenantId">,
): Promise<number> {
  return db.count(deliveryAttemptsTable, {
    tenantId,
    idempotencyKey: { startsWith: broadcastKeyPrefix(broadcastId) },
    recipientId: userId,
    channel: EMAIL_CHANNEL_NAME,
    status: DeliveryStatus.skipped,
  });
}

type HandOverIo = {
  readonly notify: NonNullable<JobContext["notify"]>;
  readonly log: JobContext["obs"]["log"];
  readonly now: () => Temporal.Instant;
};

// One failing person must not block the rest: the failure is logged and answered with undefined.
async function notifyRecipient(
  io: HandOverIo,
  db: ReturnType<typeof broadcastDb>,
  broadcast: BroadcastRow,
  recipient: BroadcastRecipientRow,
): Promise<NotifyResult | undefined> {
  try {
    return await io.notify(BroadcastNotifications.message, {
      to: recipient.userId,
      subjectKey: broadcastSubjectKey(broadcast.id, broadcast.round),
      idempotencyKey: broadcastIdempotencyKey(
        broadcast.id,
        recipient.userId,
        broadcast.round,
        recipient.mailOnly ? await skippedMailCount(db, broadcast.id, recipient) : undefined,
      ),
      data: { subject: broadcast.subject, text: mailTextOf(broadcast) },
      ...(recipient.mailOnly && { channels: [EMAIL_CHANNEL_NAME] }),
    });
  } catch (error) {
    // Neither the address nor the text goes into the log.
    io.log.warn("broadcast hand-over failed", {
      broadcastId: broadcast.id,
      recipientId: recipient.id,
      errorName: error instanceof Error ? error.name : "unknown",
    });
    return undefined;
  }
}

// The limit or the stopped channel holds for the whole tenant: the person keeps waiting, with the mail
// only once their app entry exists.
async function keepWaitingForMail(
  db: ReturnType<typeof broadcastDb>,
  recipient: BroadcastRecipientRow,
  result: NotifyResult,
  now: Temporal.Instant,
): Promise<void> {
  const changes = {
    ...(appEntryWasGiven(result) && !recipient.mailOnly && { mailOnly: true }),
    ...(hitHourlyLimit(result) && {
      heldUntil: now.add({ minutes: HOURLY_LIMIT_WAIT_MINUTES }),
    }),
  };
  if (Object.keys(changes).length === 0) return;
  await db.updateMany(broadcastRecipientsTable, changes, { id: recipient.id });
}

async function handOver(
  io: HandOverIo,
  db: ReturnType<typeof broadcastDb>,
  broadcast: BroadcastRow,
  waiting: readonly BroadcastRecipientRow[],
  mailStopped: boolean,
): Promise<void> {
  for (const recipient of waiting) {
    // Stop must catch the very next person: the state is read again before every hand-over.
    const fresh = await loadBroadcast(db, broadcast.id);
    if (fresh === undefined || !isRunning(fresh) || fresh.round !== broadcast.round) break;
    const result = await notifyRecipient(io, db, fresh, recipient);
    // skip: the notify failed, the row stays waiting for the next run
    if (result === undefined) continue;
    // A job of the round before a stop and resume must not mark anyone handed over: the resume
    // decided from the attempts who is still missing.
    const current = await loadBroadcast(db, broadcast.id);
    if (current === undefined || current.round !== broadcast.round) break;
    if (mailHeldBackForTenant(result)) {
      await keepWaitingForMail(db, recipient, result, io.now());
      // The run ends instead of trying everyone else once per minute. A stopped channel is the
      // exception: the others still get their app entry.
      if (!mailStopped || hitHourlyLimit(result)) break;
      continue;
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
  const mailStopped = await isDeliveryChannelStopped(
    ctx.services.extensions,
    tenantId,
    EMAIL_CHANNEL_NAME,
  );
  for (const broadcast of await dueBroadcasts(db, ctx.tz.now())) {
    // Every further try within the hour would only log one more skipped mail.
    const held = await db.count(broadcastRecipientsTable, {
      tenantId,
      state: RecipientState.waiting,
      heldUntil: { gt: ctx.tz.now() },
    });
    if (held > 0) break;
    const waiting = await selectMany<BroadcastRecipientRow>(
      db,
      broadcastRecipientsTable,
      {
        broadcastId: broadcast.id,
        tenantId,
        state: RecipientState.waiting,
        // A stopped channel would only log one more skipped mail per minute for someone who already
        // has the app entry, and those rows must not fill the batch.
        ...(mailStopped && { mailOnly: false }),
      },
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
    const io = { notify: ctx.notify, log: ctx.obs.log, now: () => ctx.tz.now() };
    await handOver(io, db, broadcast, waiting, mailStopped);
  }
}

// The channel can be stopped after the hand-over, and a crash can hide that the limit held a mail
// back: whoever was handed over but whose mail only did not go out yet waits again for the mail.
// A failed mail is not retried by itself, only the operator knows whether the provider works again.
async function settleOwedMails(
  db: ReturnType<typeof broadcastDb>,
  broadcastId: string,
): Promise<"reopened" | "failed" | "none"> {
  const handedOver = await selectMany<Pick<BroadcastRecipientRow, "id" | "userId" | "tenantId">>(
    db,
    broadcastRecipientsTable,
    { broadcastId, state: RecipientState.handedOver, result: null },
    { fields: ["id", "userId", "tenantId"] },
  );
  if (handedOver.length === 0) return "none";
  const mailByUser = await loadMailPerUser(db, broadcastId, {
    tenantId: [...new Set(handedOver.map((person) => person.tenantId))],
  });
  const ids = handedOver
    .filter((person) => {
      const mail = mailByUser.get(person.userId);
      return mail?.status === DeliveryStatus.skipped && isTenantWideHold(mail.error);
    })
    .map((person) => person.id);
  if (ids.length === 0) {
    const failed = handedOver.some((person) => {
      const mail = mailByUser.get(person.userId);
      return mail?.status === DeliveryStatus.failed && !isReturnedMail(mail.status, mail.error);
    });
    return failed ? "failed" : "none";
  }
  for (const chunk of chunksOf(ids)) {
    await db.updateMany(
      broadcastRecipientsTable,
      { state: RecipientState.waiting, mailOnly: true },
      { id: chunk },
    );
  }
  return "reopened";
}

// "Done" means nobody is waiting, no mail is still in the delivery queue and none is owed; before
// that a stop still has something to catch. A failed mail stops the broadcast so the operator can
// continue or end it. The lifetime of the message ends it in any case.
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
  let owed: "failed" | "none" = "none";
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
            tenantId: closed,
          });
    if (waiting - waitingInClosed > 0) return;
    const recipientTenants = await selectMany<Pick<BroadcastRecipientRow, "tenantId">>(
      db,
      broadcastRecipientsTable,
      { broadcastId },
      { fields: ["tenantId"], distinctOn: ["tenantId"] },
    );
    const onTheWay = await db.count(deliveryAttemptsTable, {
      tenantId: recipientTenants.map((person) => person.tenantId),
      idempotencyKey: { startsWith: broadcastKeyPrefix(broadcastId) },
      channel: EMAIL_CHANNEL_NAME,
      status: DeliveryStatus.queued,
    });
    if (onTheWay > 0) return;
    const settled = await settleOwedMails(db, broadcastId);
    if (settled === "reopened") return;
    owed = settled;
  }
  // No stoppedByUserId: that is how the detail page tells this stop from an operator's.
  const changes =
    owed === "failed"
      ? { state: BroadcastState.stopped, stoppedAt: Temporal.Now.instant() }
      : { state: BroadcastState.done };
  // A failed update means a stop got in between; the stop wins and the next run does not touch it.
  await broadcastExecutor.update({ id: row.id, version: row.version, changes }, systemUser, db);
}
