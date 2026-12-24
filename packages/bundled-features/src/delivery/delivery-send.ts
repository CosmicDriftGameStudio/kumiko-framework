import type { DeliveryErrorCode } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { mailAddressHash } from "./address-block.ts";
import { appendAttemptEvent, logAttempt } from "./attempt-log.ts";
import { COLLECTED_MAIL_NOTIFICATION, DeliveryJobs, deliveryPriorityRank } from "./constants.ts";
import { isHeldNow } from "./delivery-hold.ts";
import {
  type DeliverArgs,
  entryFor,
  logChannelError,
  logDelivery,
  logFailure,
  logSkip,
  type NotifyRun,
  recordDelivery,
  withIdempotencyKey,
} from "./delivery-run.ts";
import { sealJobContent } from "./job-content-seal.ts";
import { sealMailProof } from "./proofs.ts";
import type { ChannelResult, DeliveryLogEntry } from "./types.ts";

// A queued channel records a `queued` attempt up front and hands off to the delivery.send job,
// which appends the terminal event on the same attempt stream.
async function enqueueSend(run: NotifyRun, args: DeliverArgs): Promise<void> {
  const { channel, address, message, recipientId, recipient, origin } = args;
  const { registry, addressCipher } = run.service;
  if (!run.jobDispatcher || !addressCipher) {
    throw new InternalError({
      message: "delivery: queued send without job dispatcher or cipher",
    });
  }
  const entry = {
    ...entryFor(run, channel.name, recipientId),
    recipientAddress: address,
    status: "queued",
    error: null,
  } as const;
  const queuedEntry = withIdempotencyKey(run, entry);
  const deliveryAttemptId = await logAttempt(run.db, registry, queuedEntry);
  try {
    await run.jobDispatcher.dispatch(
      DeliveryJobs.send,
      {
        channelName: channel.name,
        ...(await sealJobContent(
          { address, message, ...(origin !== undefined && { origin }) },
          run.tenantId,
          addressCipher,
        )),
        tenantId: run.tenantId,
        recipientId,
        notificationType: run.notificationType,
        deliveryAttemptId,
        priority: run.priority,
        ...(run.jobIdempotencyKey !== undefined && { idempotencyKey: run.jobIdempotencyKey }),
        ...(run.idempotencyKey !== undefined && { notifyIdempotencyKey: run.idempotencyKey }),
        notifyCallId: run.callId,
        ...(run.subjectKey !== undefined && { subjectKey: run.subjectKey }),
        // Every type: a hold released with "discard" drops by queue time, catalog entry or not.
        queuedAt: Date.now(),
        notifiedAt: run.notifiedAtEpochMs,
        // The collected mail has no catalog entry, yet its send job re-checks the person too.
        ...(recipient.kind === "user" &&
          (run.catalogEntry !== undefined ||
            run.notificationType === COLLECTED_MAIL_NOTIFICATION) && { recipientIsUser: true }),
      },
      { priority: deliveryPriorityRank[run.priority] },
    );
  } catch (err) {
    // Closes the queued attempt on its own stream: a rethrow would make the caller log a second
    // failed attempt and leave this one queued forever. On-behalf and target stay on the first event.
    const failedEntry = withIdempotencyKey(
      { idempotencyKey: run.idempotencyKey },
      { ...entry, status: "failed", error: "channel_error" },
    );
    logChannelError(run, channel.name, "job dispatch failed", err);
    await appendAttemptEvent(run.db, registry, deliveryAttemptId, failedEntry);
    recordDelivery(run, failedEntry, deliveryAttemptId);
    return;
  }
  recordDelivery(run, queuedEntry, deliveryAttemptId);
}

// Inline (inApp), no job runner, or no address cipher: render and send synchronously so no
// plaintext address lands in a job payload.
async function sendInline(run: NotifyRun, args: DeliverArgs): Promise<void> {
  const { channel, address, message, channelCtx, recipientId } = args;
  const { registry, addressCipher } = run.service;
  // Chosen before the send: a mail carries it as a header and the log row is written under it.
  const attemptId = generateId();
  const sendCtx = { ...channelCtx, deliveryAttemptId: attemptId };
  let failureCode: DeliveryErrorCode = "render_failed";
  let result: ChannelResult;
  try {
    const rendered = await channel.render?.(message, sendCtx);
    // A text that cannot be sealed does not leave.
    failureCode = "send_failed";
    if (rendered !== undefined) {
      await sealMailProof(
        run.db,
        {
          registry,
          channelName: channel.name,
          notificationType: run.notificationType,
          tenantId: run.tenantId,
          deliveryAttemptId: attemptId,
          recipientId,
          address,
          rendered,
          now: () => Temporal.Now.instant(),
        },
        addressCipher,
      );
    }
    result = await channel.send(address, message, sendCtx, rendered);
  } catch (err) {
    const failed = { ...entryFor(run, channel.name, recipientId), recipientAddress: address };
    await logFailure(run, failed, failureCode, err, attemptId);
    // skip: logFailure recorded and logged the failure
    return;
  }
  const sentEntry: DeliveryLogEntry = {
    ...entryFor(run, channel.name, recipientId),
    // The address is encrypted under the recipient's key, which an erased person no longer has.
    recipientAddress: result.error === "no_address" ? null : (result.address ?? address),
    status: result.status,
    error: result.error ?? null,
    ...(result.confirmed === false && { confirmed: result.confirmed }),
  };
  // The message is out: a throwing log write must not reach the caller's catch, which
  // would book "failed" and free the idempotency key so a retry sends it twice.
  try {
    await logDelivery(run, sentEntry, attemptId);
  } catch (err) {
    logChannelError(run, channel.name, "sent but attempt log failed", err);
    recordDelivery(run, sentEntry);
  }
}

export async function deliverViaChannel(run: NotifyRun, args: DeliverArgs): Promise<void> {
  const { channel, address, recipientId } = args;
  const { registry, addressCipher } = run.service;
  const queued = channel.mode === "queued";
  if (queued && run.jobDispatcher && addressCipher) {
    await enqueueSend(run, args);
  } else if (
    // Without a job runner nothing can wait, so a hold on a queued channel skips the message.
    queued &&
    (await isHeldNow(run.db, registry, {
      tenantId: run.tenantId,
      channel: channel.name,
      notificationType: run.notificationType,
    }))
  ) {
    const addressHash = mailAddressHash(channel.name, address);
    await logSkip(run, channel.name, recipientId, "held", {
      ...(addressHash !== undefined && { addressHash }),
    });
  } else {
    await sendInline(run, args);
  }
}
