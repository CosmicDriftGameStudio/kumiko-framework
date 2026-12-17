import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import {
  catalogEntryOf,
  categoryOfPreferenceType,
  IN_APP_CHANNEL_NAME,
  kindOfCategory,
} from "../notification-catalog.ts";
import { currentNotificationType } from "../notification-type-aliases.ts";
import { upsertPreference } from "../upsert-preference.ts";
import { DeliveryErrors } from "../web/public-names.ts";

export const setPreferenceWrite = defineWriteHandler({
  name: "setPreference",
  schema: z.object({
    notificationType: z.string(), // qualified name, "*" or "category:<id>"
    channel: z.string(), // "inApp", "email", etc. or "*"
    enabled: z.boolean(),
  }),
  // Every user manages their own preferences; tenant+user scoping is on the WHERE.
  access: {
    openToAll: {
      reason:
        "each signed-in user changes only their own notification preferences; the " +
        "write is scoped to the caller's own tenantId and userId via ctx.systemDb.scopedTo",
    },
  },
  description:
    "Enables or disables one notification type and channel combination for the calling user, where either side may be the wildcard * as a catch-all; use it when a user changes their own notification settings.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { channel, enabled } = event.payload;
    const notificationType = currentNotificationType(ctx.registry, event.payload.notificationType);
    const { id: userId, tenantId } = event.user;

    const category = categoryOfPreferenceType(notificationType);
    const kind =
      category === undefined
        ? catalogEntryOf(ctx.registry, notificationType)?.kind
        : kindOfCategory(ctx.registry, category);
    if (category !== undefined && kind === undefined) {
      return unprocessable(DeliveryErrors.unknownCategory, "delivery.errors.unknownCategory", {
        category,
      });
    }
    if (kind === "security") {
      return unprocessable(
        DeliveryErrors.securityNotAdjustable,
        "delivery.errors.securityNotAdjustable",
      );
    }
    if (kind === "notice" && channel === IN_APP_CHANNEL_NAME && !enabled) {
      return unprocessable(DeliveryErrors.inAppNoticeStays, "delivery.errors.inAppNoticeStays");
    }

    // delivery runs in system-scope (feature.ts r.systemScope()) — ctx.systemDb
    // is guaranteed there. No client-supplied userId exists on this payload;
    // scopedTo is the enforcement path that keeps it that way.
    const db = ctx.systemDb.scopedTo(tenantId);

    const result = await upsertPreference(db, event.user, {
      tenantId,
      userId,
      notificationType,
      channel,
      enabled,
    });
    if (!result.isSuccess) return result;
    return { isSuccess: true, data: { notificationType, channel, enabled } };
  },
});
