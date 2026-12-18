import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { Registry, SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import {
  FOLLOW_DEFAULT,
  type RequestedMode,
  strongerMode,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { unprocessable } from "../shared/index.ts";
import { DEFAULT_COLLECTED_MAIL_HOURS } from "./constants.ts";
import { type NotificationPolicyRow, selectNotificationPolicies } from "./db/queries/policies.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "./db/queries/preferences.ts";
import {
  catalogEntryOf,
  categoryOfPreferenceType,
  entriesOfCategory,
  IN_APP_CHANNEL_NAME,
  kindOfCategory,
  supportsCollected,
  supportsWhenUnread,
  teamDefaultFor,
} from "./notification-catalog.ts";
import { currentNotificationType } from "./notification-type-aliases.ts";
import { notificationPreferencesTable } from "./tables.ts";
import { namesInCategory, writeChoices } from "./unsubscribe-category.ts";
import { DeliveryErrors } from "./web/public-names.ts";

export type PreferenceChoice = {
  readonly notificationType: string;
  readonly channel: string;
  readonly enabled?: boolean | undefined;
  readonly mode?: RequestedMode | undefined;
};

export type PreparedPreference = {
  readonly notificationType: string;
  readonly channel: string;
  readonly mode: RequestedMode;
};

export function requestedModeOf(payload: {
  readonly enabled?: boolean | undefined;
  readonly mode?: RequestedMode | undefined;
}): RequestedMode | undefined {
  if (payload.mode !== undefined) return payload.enabled === undefined ? payload.mode : undefined;
  if (payload.enabled === undefined) return undefined;
  return payload.enabled ? "immediate" : "never";
}

export function catalogEntriesOf(registry: Registry, notificationType: string) {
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

function collectedAllowedFor(
  registry: Registry,
  notificationType: string,
  channel: string,
  collectedHours: readonly number[],
): boolean {
  const entries = catalogEntriesOf(registry, notificationType);
  return (
    entries.length > 0 &&
    entries.every((entry) => supportsCollected(entry, channel, collectedHours))
  );
}

function kindOfType(registry: Registry, notificationType: string) {
  const category = categoryOfPreferenceType(notificationType);
  return category === undefined
    ? catalogEntryOf(registry, notificationType)?.kind
    : kindOfCategory(registry, category);
}

// Checks that do not depend on the tenant: the same catalog applies in every tenant.
export function prepareMemberPreference(
  registry: Registry,
  choice: PreferenceChoice,
  collectedHours: readonly number[] = DEFAULT_COLLECTED_MAIL_HOURS,
): PreparedPreference | WriteFailure {
  const requested = requestedModeOf(choice);
  if (requested === undefined) {
    return unprocessable(DeliveryErrors.modeOrEnabled, "delivery.errors.modeOrEnabled");
  }
  const { channel } = choice;
  const notificationType = currentNotificationType(registry, choice.notificationType);
  const category = categoryOfPreferenceType(notificationType);
  const kind = kindOfType(registry, notificationType);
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
  if (kind === "notice" && channel === IN_APP_CHANNEL_NAME && requested === "never") {
    return unprocessable(DeliveryErrors.inAppNoticeStays, "delivery.errors.inAppNoticeStays");
  }
  if (requested === "when-unread" && !whenUnreadAllowedFor(registry, notificationType, channel)) {
    return unprocessable(
      DeliveryErrors.whenUnreadNotPossible,
      "delivery.errors.whenUnreadNotPossible",
    );
  }
  if (
    requested === "collected" &&
    !collectedAllowedFor(registry, notificationType, channel, collectedHours)
  ) {
    return unprocessable(
      DeliveryErrors.collectedNotPossible,
      "delivery.errors.collectedNotPossible",
    );
  }
  return { notificationType, channel, mode: requested };
}

export function isPreparedPreference(
  value: PreparedPreference | WriteFailure,
): value is PreparedPreference {
  return !("isSuccess" in value);
}

// A locked team default is a floor: the own choice may only match or exceed it.
export async function lockedPolicyAbove(
  db: TenantDb,
  registry: Registry,
  tenantId: TenantId,
  prepared: PreparedPreference,
): Promise<NotificationPolicyRow | undefined> {
  // skip: without an own choice the team default applies by itself
  if (prepared.mode === FOLLOW_DEFAULT) return undefined;
  const entries = catalogEntriesOf(registry, prepared.notificationType);
  // skip: no catalog entry, no team default to respect
  if (entries.length === 0) return undefined;
  const policies = await selectNotificationPolicies(db, tenantId);
  for (const entry of entries) {
    const teamDefault = teamDefaultFor(entry, prepared.channel, policies);
    if (
      teamDefault?.locked === true &&
      strongerMode(teamDefault.mode, prepared.mode) !== prepared.mode
    ) {
      return policies.find(
        (row) => row.category === entry.category && row.channel === prepared.channel,
      );
    }
  }
  return undefined;
}

// A choice for the whole topic replaces earlier choices for its single notifications: those win at
// delivery, so an old opt-out would otherwise keep the topic off although the person switched it on.
async function singleRowsToAlign(args: {
  readonly db: TenantDb;
  readonly registry: Registry;
  readonly actor: SessionUser;
  readonly userId: string;
  readonly prepared: PreparedPreference;
}): Promise<readonly { readonly notificationType: string; readonly mode: RequestedMode }[]> {
  const { db, registry, actor, userId, prepared } = args;
  const category = categoryOfPreferenceType(prepared.notificationType);
  if (category === undefined) return [];
  const rows = await selectMany<NotificationPreferenceRow>(db, notificationPreferencesTable, {
    tenantId: actor.tenantId,
    userId,
    notificationType: [...namesInCategory(registry, category)],
    channel: [prepared.channel, "*"],
    ...STANDING_CHOICE,
  });
  return [...new Set(rows.map((row) => row.notificationType))].map((notificationType) => ({
    notificationType,
    mode: prepared.mode,
  }));
}

export type MemberPreferenceOutcome =
  | { readonly status: "written" }
  | { readonly status: "locked"; readonly lock: NotificationPolicyRow }
  | { readonly status: "failed"; readonly failure: WriteFailure };

// One tenant: its own lock check, then the write. `actor.tenantId` is the tenant written to.
export async function writeMemberPreference(args: {
  readonly db: TenantDb;
  readonly registry: Registry;
  readonly actor: SessionUser;
  readonly userId: string;
  readonly prepared: PreparedPreference;
}): Promise<MemberPreferenceOutcome> {
  const { db, registry, actor, userId, prepared } = args;
  const lock = await lockedPolicyAbove(db, registry, actor.tenantId, prepared);
  if (lock !== undefined) return { status: "locked", lock };
  const failure = await writeChoices(
    { db, actor, tenantId: actor.tenantId, userId, channel: prepared.channel },
    [...(await singleRowsToAlign(args)), prepared],
  );
  return failure === undefined ? { status: "written" } : { status: "failed", failure };
}
