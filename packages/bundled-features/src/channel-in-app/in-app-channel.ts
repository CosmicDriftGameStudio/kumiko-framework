import { KeyErasedError } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { tenantChannel } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { IN_APP_NOTIFICATION_DELIVERED_EVENT } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { type ChannelContext, type DeliveryChannel, wasWithdrawn } from "../delivery/index.ts";
import { targetOfNotificationData, withoutPushData } from "./in-app-target.ts";
import { encryptMessageTexts, type InAppMessageTexts } from "./message-pii.ts";
import { inAppMessagesTable } from "./tables.ts";

const log = createFallbackLogger("channel-in-app");

// A withdrawal between the check before the send and the insert would leave the row open.
async function resolveIfWithdrawnMeanwhile(ctx: ChannelContext, rowId: string): Promise<void> {
  const { subjectKey, notifiedAtEpochMs } = ctx;
  // skip: only a message with a subject can be withdrawn
  if (subjectKey === undefined || notifiedAtEpochMs === undefined) return;
  // The row is stored, so a failure here must not turn the delivery into a retried one.
  try {
    if (await wasWithdrawn(ctx.db, ctx.tenantId, subjectKey, notifiedAtEpochMs)) {
      await updateMany(
        ctx.db,
        inAppMessagesTable,
        { isRead: true, resolvedAt: Temporal.Now.instant() },
        { id: rowId },
      );
    }
  } catch (error) {
    log.warn("in-app withdrawal check failed; the notification is stored", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export const inAppChannel: DeliveryChannel = {
  name: "inApp",
  mode: "inline",

  async resolve(userId) {
    // InApp always resolves — the userId IS the address
    return String(userId);
  },

  async send(address, message, ctx) {
    // address is the user-id string after the ES migration — keep it as-is.
    const userId = address;

    // A malformed target drops only the link, never the notification.
    const target = targetOfNotificationData(message.data);
    const storedData =
      message.data === undefined
        ? null
        : JSON.stringify({ ...withoutPushData(message.data), target: target ?? undefined });

    let texts: InAppMessageTexts;
    try {
      texts = await encryptMessageTexts(userId, {
        title: message.title,
        body: message.body ?? null,
        data: storedData,
      });
    } catch (error) {
      // The person was erased: there is no inbox left to write to.
      if (error instanceof KeyErasedError) return { status: "skipped", error: "no_address" };
      throw error;
    }
    const row = await ctx.db.insertOne<{ id: string }>(inAppMessagesTable, {
      userId,
      notificationType: message.notificationType,
      ...texts,
      idempotencyKey: ctx.idempotencyKey ?? null,
      notifyCallId: ctx.notifyCallId ?? null,
      subjectKey: ctx.subjectKey ?? null,
    });

    if (row !== undefined) await resolveIfWithdrawnMeanwhile(ctx, row.id);

    if (ctx.sseBroker) {
      // The row is stored, so a failing push (e.g. Redis down) must not turn the delivery into
      // a failure that gets retried and stored twice. Clients fetch the inbox on reconnect.
      try {
        await ctx.sseBroker.pushToChannel(tenantChannel(ctx.tenantId), {
          type: IN_APP_NOTIFICATION_DELIVERED_EVENT,
          data: { id: row?.id, userId, notificationType: message.notificationType },
        });
      } catch (error) {
        log.warn("in-app SSE push failed; the notification is stored", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { status: "sent", address };
  },

  async wasRead(db, { tenantId, userId, notifyCallId }) {
    const messages = await selectMany<{ isRead: boolean }>(db, inAppMessagesTable, {
      tenantId,
      userId,
      notifyCallId,
    });
    return messages.some((message) => message.isRead);
  },

  // readAt stays as it was: a message that was read before keeps the time it was read.
  // Rows resolved earlier keep the time they were resolved.
  async withdraw(db, { tenantId, subjectKey }) {
    const changed = await updateMany<{ userId: string }>(
      db,
      inAppMessagesTable,
      { isRead: true, resolvedAt: Temporal.Now.instant() },
      { tenantId, subjectKey, resolvedAt: null },
    );
    return [...new Set(changed.map((row) => row.userId))];
  },
};
