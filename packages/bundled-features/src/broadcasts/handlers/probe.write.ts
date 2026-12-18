import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../../delivery/index.ts";
import {
  BroadcastErrors,
  BroadcastNotifications,
  PROBE_LIMIT_PER_HOUR,
  PROBE_SUBJECT_KEY_PREFIX,
} from "../constants.ts";
import { mailTextOf } from "../notifications.ts";
import { failBroadcast } from "../rules.ts";
import { broadcastDb, loadBroadcast } from "../store.ts";

export const probeBroadcastWrite = defineWriteHandler({
  name: "probe",
  schema: z.object({ id: z.string().uuid() }),
  access: { roles: access.systemAdmin },
  agent: { expose: false, risk: "high" },
  description:
    "Sends the broadcast as a probe to the caller's own address only. The subject starts with a short word for test in the language of the caller and the probe is not counted in the result of the broadcast.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const row = await loadBroadcast(db, event.payload.id);
    if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
    const keyPrefix = `${PROBE_SUBJECT_KEY_PREFIX}${event.user.id}:`;
    const lastHour = await selectMany<{ readonly id: string }>(
      db,
      deliveryAttemptsTable,
      {
        idempotencyKey: { startsWith: keyPrefix },
        channel: EMAIL_CHANNEL_NAME,
        createdAt: { gte: Temporal.Now.instant().subtract({ hours: 1 }) },
      },
      { fields: ["id"] },
    );
    if (lastHour.length >= PROBE_LIMIT_PER_HOUR) {
      return failBroadcast(BroadcastErrors.probeLimit, { limit: PROBE_LIMIT_PER_HOUR });
    }
    // skip: no delivery mounted, the probe cannot go anywhere
    if (ctx.notify === undefined) return failBroadcast(BroadcastErrors.noAddress);
    // immediate: inside the write the delivery would wait for the commit and report nothing back.
    const sent = await ctx.notify(BroadcastNotifications.message, {
      immediate: true,
      to: event.user.id,
      subjectKey: `${PROBE_SUBJECT_KEY_PREFIX}${row.id}`,
      idempotencyKey: `${keyPrefix}${generateId()}`,
      data: {
        subject: `${createDeclaredI18n(ctx.registry).t("broadcasts.probe.subjectPrefix", ctx.locale)}${row.subject}`,
        text: mailTextOf(row),
        target: null,
      },
    });
    // No address, a blocked address or a switched-off mail leaves nothing but a skipped row: not a probe.
    const mailWentOut = sent.deliveries.some(
      (d) => d.channel === EMAIL_CHANNEL_NAME && (d.status === "sent" || d.status === "queued"),
    );
    if (!mailWentOut) return failBroadcast(BroadcastErrors.noAddress);
    return { isSuccess: true, data: { id: row.id } };
  },
});
