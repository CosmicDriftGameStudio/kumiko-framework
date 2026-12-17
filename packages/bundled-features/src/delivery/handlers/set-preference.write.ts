import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type Registry,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { type NotificationPolicyRow, selectNotificationPolicies } from "../db/queries/policies.ts";
import {
  DELIVERY_MODES,
  type DeliveryMode,
  preferenceFieldsOfMode,
  strongerMode,
} from "../effective-delivery-mode.ts";
import {
  catalogEntryOf,
  categoryOfPreferenceType,
  entriesOfCategory,
  IN_APP_CHANNEL_NAME,
  kindOfCategory,
  supportsWhenUnread,
  teamDefaultFor,
} from "../notification-catalog.ts";
import { currentNotificationType } from "../notification-type-aliases.ts";
import { upsertPreference } from "../upsert-preference.ts";
import { DeliveryErrors } from "../web/public-names.ts";

function requestedModeOf(payload: {
  readonly enabled?: boolean | undefined;
  readonly mode?: DeliveryMode | undefined;
}): DeliveryMode | undefined {
  if (payload.mode !== undefined) return payload.enabled === undefined ? payload.mode : undefined;
  if (payload.enabled === undefined) return undefined;
  return payload.enabled ? "immediate" : "never";
}

function catalogEntriesOf(registry: Registry, notificationType: string) {
  const category = categoryOfPreferenceType(notificationType);
  if (category !== undefined) return entriesOfCategory(registry, category);
  const entry = catalogEntryOf(registry, notificationType);
  return entry === undefined ? [] : [entry];
}

function whenUnreadAllowedFor(
  registry: Registry,
  notificationType: string,
  channel: string,
): boolean {
  const entries = catalogEntriesOf(registry, notificationType);
  return entries.length > 0 && entries.every((entry) => supportsWhenUnread(entry, channel));
}

// A locked team default is a floor: the own choice may only match or exceed it.
async function lockedPolicyAbove(
  db: TenantDb,
  registry: Registry,
  tenantId: TenantId,
  notificationType: string,
  channel: string,
  requested: DeliveryMode,
): Promise<NotificationPolicyRow | undefined> {
  const entries = catalogEntriesOf(registry, notificationType);
  // skip: no catalog entry, no team default to respect
  if (entries.length === 0) return undefined;
  const policies = await selectNotificationPolicies(db, tenantId);
  for (const entry of entries) {
    const teamDefault = teamDefaultFor(entry, channel, policies);
    if (teamDefault?.locked === true && strongerMode(teamDefault.mode, requested) !== requested) {
      return policies.find((row) => row.category === entry.category && row.channel === channel);
    }
  }
  return undefined;
}

export const setPreferenceWrite = defineWriteHandler({
  name: "setPreference",
  schema: z.object({
    notificationType: z.string(), // qualified name, "*" or "category:<id>"
    channel: z.string(), // "inApp", "email", etc. or "*"
    // Either enabled or mode; mode adds "when-unread" to on and off.
    enabled: z.boolean().optional(),
    mode: z.enum(DELIVERY_MODES).optional(),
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
    const { channel } = event.payload;
    const requested = requestedModeOf(event.payload);
    if (requested === undefined) {
      return unprocessable(DeliveryErrors.modeOrEnabled, "delivery.errors.modeOrEnabled");
    }
    const { enabled, onlyUnread } = preferenceFieldsOfMode(requested);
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

    if (
      requested === "when-unread" &&
      !whenUnreadAllowedFor(ctx.registry, notificationType, channel)
    ) {
      return unprocessable(
        DeliveryErrors.whenUnreadNotPossible,
        "delivery.errors.whenUnreadNotPossible",
      );
    }

    // delivery runs in system-scope (feature.ts r.systemScope()) — ctx.systemDb
    // is guaranteed there. No client-supplied userId exists on this payload;
    // scopedTo is the enforcement path that keeps it that way.
    const db = ctx.systemDb.scopedTo(tenantId);

    const lock = await lockedPolicyAbove(
      db,
      ctx.registry,
      tenantId,
      notificationType,
      channel,
      requested,
    );
    if (lock !== undefined) {
      return unprocessable(DeliveryErrors.lockedByPolicy, "delivery.errors.lockedByPolicy", {
        mode: lock.mode,
        setByUserId: lock.setByUserId,
      });
    }

    const result = await upsertPreference(db, event.user, {
      tenantId,
      userId,
      notificationType,
      channel,
      enabled,
      onlyUnread,
    });
    if (!result.isSuccess) return result;
    return { isSuccess: true, data: { notificationType, channel, enabled, mode: requested } };
  },
});
