import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type {
  NotificationCatalogEntry,
  Registry,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import {
  DELIVERY_MODES,
  FOLLOW_DEFAULT,
  type RequestedMode,
} from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import { selectPoliciesOfMember } from "./db/queries/policies.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "./db/queries/preferences.ts";
import { appHasInbox } from "./delivery-channels.ts";
import { modeOfPreference, preferenceFieldsOfMode } from "./effective-delivery-mode.ts";
import { catalogDeliveryMode, categoryPreferenceType } from "./notification-catalog.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { notificationPreferencesTable } from "./tables.ts";
import { clearPreference, upsertPreference } from "./upsert-preference.ts";

// Where one tenant stood before the link switched the topic off: enough to put it back, and
// signed into the undo token so the undo form can never carry its own values.
export const restoreRowSchema = z.object({
  notificationType: z.string().min(1),
  mode: z.enum(DELIVERY_MODES),
});

export const restorePlanSchema = z.object({
  // What the topic did, for the words on the undo button.
  mode: z.enum(DELIVERY_MODES),
  // What the undo writes; "default" when the person had no choice of their own for the topic.
  own: z.enum([...DELIVERY_MODES, FOLLOW_DEFAULT]),
  rows: z.array(restoreRowSchema).max(50),
});

export type RestorePlan = z.infer<typeof restorePlanSchema>;

// Every name the category's notifications are stored under, former names included.
export function namesInCategory(registry: Registry, category: string): readonly string[] {
  const names: string[] = [];
  for (const [name, definition] of registry.getAllNotifications()) {
    if (definition.catalog?.category === category) {
      names.push(...notificationTypeNames(registry, name));
    }
  }
  return names;
}

type OwnRow = NotificationPreferenceRow;

async function readOwnRows(
  db: TenantDb,
  tenantId: TenantId,
  userId: string,
): Promise<readonly OwnRow[]> {
  return selectMany<OwnRow>(db, notificationPreferencesTable, {
    userId,
    tenantId,
    ...STANDING_CHOICE,
  });
}

// A stronger row of a single notification beats the category row, so the topic would stay on.
// Rows already on "never" are left alone: they stay valid and need no undo.
function strongerExactRows(rows: readonly OwnRow[], names: readonly string[], channel: string) {
  return rows.filter(
    (row) =>
      names.includes(row.notificationType) &&
      row.channel === channel &&
      modeOfPreference(row) !== "never",
  );
}

export type CategoryUnsubscribed = { readonly restore: RestorePlan };

type Choice = { readonly notificationType: string; readonly mode: RequestedMode };

// Stops at the first refused write, so the caller never reports a choice that was not stored.
export async function writeChoices(
  args: {
    readonly db: TenantDb;
    readonly actor: SessionUser;
    readonly tenantId: TenantId;
    readonly userId: string;
    readonly channel: string;
  },
  choices: readonly Choice[],
): Promise<WriteFailure | undefined> {
  const { db, actor, tenantId, userId, channel } = args;
  for (const { notificationType, mode } of choices) {
    const key = { tenantId, userId, notificationType, channel };
    const result =
      mode === FOLLOW_DEFAULT
        ? await clearPreference(db, actor, key)
        : await upsertPreference(db, actor, { ...key, ...preferenceFieldsOfMode(mode) });
    if (!result.isSuccess) return result;
  }
  return undefined;
}

// Switches the whole topic of a notification off on one channel for one person in one tenant:
// the category row, and any single-notification row of the topic that would override it.
export async function unsubscribeCategory(args: {
  readonly db: TenantDb;
  readonly registry: Registry;
  readonly actor: SessionUser;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly entry: NotificationCatalogEntry;
  readonly notificationType: string;
  readonly channel: string;
}): Promise<CategoryUnsubscribed | WriteFailure> {
  const { db, registry, tenantId, userId, entry, notificationType, channel } = args;
  const names = namesInCategory(registry, entry.category);
  const rows = await readOwnRows(db, tenantId, userId);
  const overriding = strongerExactRows(rows, names, channel);
  const policies = await selectPoliciesOfMember(db, tenantId, userId);
  const ownRow = rows.find(
    (row) =>
      row.notificationType === categoryPreferenceType(entry.category) && row.channel === channel,
  );
  // What the topic did before any single-notification row is looked at: named on the undo button.
  const previous = catalogDeliveryMode({
    entry,
    rows: rows.filter((row) => !names.includes(row.notificationType)),
    policies,
    names: notificationTypeNames(registry, notificationType),
    channelName: channel,
    collectedHours: collectedMailHoursOf(registry),
    hasInbox: appHasInbox(registry),
  });

  const failure = await writeChoices(args, [
    ...overriding.map((row) => ({
      notificationType: row.notificationType,
      mode: "never" as const,
    })),
    { notificationType: categoryPreferenceType(entry.category), mode: "never" },
  ]);
  if (failure !== undefined) return failure;
  return {
    restore: {
      mode: previous,
      own: ownRow === undefined ? FOLLOW_DEFAULT : modeOfPreference(ownRow),
      rows: overriding.map((row) => ({
        notificationType: row.notificationType,
        mode: modeOfPreference(row),
      })),
    },
  };
}

// The undo: the topic row gets the value it had, the single rows get theirs back. A locked team
// default set meanwhile still wins at delivery, so nothing needs to be checked here.
export async function restoreCategory(args: {
  readonly db: TenantDb;
  readonly actor: SessionUser;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly category: string;
  readonly channel: string;
  readonly restore: RestorePlan;
}): Promise<WriteFailure | undefined> {
  return writeChoices(args, [
    { notificationType: categoryPreferenceType(args.category), mode: args.restore.own },
    ...args.restore.rows,
  ]);
}
