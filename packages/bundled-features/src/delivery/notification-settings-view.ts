import type { NotificationCatalogEntry, Registry } from "@cosmicdrift/kumiko-framework/engine";
import { type DeliveryMode, strongerMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import type { NotificationPolicyRow } from "./db/queries/policies.ts";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";
import { appHasChannel, appHasInbox } from "./delivery-channels.ts";
import { modeOfPreference, weakestMode } from "./effective-delivery-mode.ts";
import {
  catalogDeliveryMode,
  categoryPreferenceType,
  IN_APP_CHANNEL_NAME,
  isChannelAllowedByCatalog,
  supportsCollected,
  supportsWhenUnread,
  teamDefaultFor,
} from "./notification-catalog.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";

export type CatalogCategoryInfo = {
  readonly category: string;
  readonly kind: NotificationCatalogEntry["kind"];
  readonly notifications: readonly {
    readonly name: string;
    readonly entry: NotificationCatalogEntry;
  }[];
  /** Only channels the app has mounted: a switch for any other would do nothing. */
  readonly channels: readonly string[];
  readonly whenUnreadChannels: readonly string[];
  readonly collectedChannels: readonly string[];
  readonly rings: boolean;
};

// "Only if unread" needs a list in the app where the message can be read.
export function canWaitForRead(
  registry: Registry,
  entry: NotificationCatalogEntry,
  channel: string,
): boolean {
  return supportsWhenUnread(entry, channel) && appHasInbox(registry);
}

// Categories in the order the catalog registered them; one category belongs to one kind.
export function catalogCategories(
  registry: Registry,
  includeEntry: (entry: NotificationCatalogEntry) => boolean = () => true,
): readonly CatalogCategoryInfo[] {
  const collectedHours = collectedMailHoursOf(registry);
  const byCategory = new Map<string, { name: string; entry: NotificationCatalogEntry }[]>();
  for (const [name, definition] of registry.getAllNotifications()) {
    if (definition.catalog === undefined || !includeEntry(definition.catalog)) continue;
    const list = byCategory.get(definition.catalog.category) ?? [];
    list.push({ name, entry: definition.catalog });
    byCategory.set(definition.catalog.category, list);
  }
  return [...byCategory].flatMap(([category, notifications]) => {
    const first = notifications[0];
    if (first === undefined) return [];
    const channels = [
      ...new Set(notifications.flatMap(({ entry }) => Object.keys(entry.channels))),
    ].filter((channel) => appHasChannel(registry, channel));
    // A notification that never uses the channel has no say in how the channel sends.
    const everyUserOf = (
      channel: string,
      supports: (entry: NotificationCatalogEntry) => boolean,
    ): boolean =>
      notifications.every(
        ({ entry }) => !isChannelAllowedByCatalog(entry, channel) || supports(entry),
      );
    return [
      {
        category,
        kind: first.entry.kind,
        notifications,
        channels,
        whenUnreadChannels: channels.filter((channel) =>
          everyUserOf(channel, (entry) => canWaitForRead(registry, entry, channel)),
        ),
        collectedChannels: channels.filter((channel) =>
          everyUserOf(channel, (entry) => supportsCollected(entry, channel, collectedHours)),
        ),
        rings: notifications.some(({ entry }) => entry.sound === true),
      },
    ];
  });
}

// The list in the app shows every notice anyway, so a category with no other channel has nothing to choose.
export function hasChoiceBeyondInApp(info: CatalogCategoryInfo): boolean {
  return info.channels.some((channel) => channel !== IN_APP_CHANNEL_NAME);
}

export function hasEmailChannel(info: CatalogCategoryInfo): boolean {
  return info.channels.includes(EMAIL_CHANNEL_NAME);
}

export function ownCategoryMode(
  rows: readonly NotificationPreferenceRow[],
  category: string,
  channel: string,
): DeliveryMode | null {
  const row = rows.find(
    (candidate) =>
      candidate.notificationType === categoryPreferenceType(category) &&
      candidate.channel === channel,
  );
  return row === undefined ? null : modeOfPreference(row);
}

// Looks at the single notifications too: a choice from before the categories still counts.
export function hasOwnCategoryChoice(
  registry: Registry,
  info: CatalogCategoryInfo,
  rows: readonly NotificationPreferenceRow[],
  channel: string,
): boolean {
  if (ownCategoryMode(rows, info.category, channel) !== null) return true;
  const names = info.notifications.flatMap(({ name }) => notificationTypeNames(registry, name));
  return rows.some(
    (row) =>
      names.includes(row.notificationType) && (row.channel === channel || row.channel === "*"),
  );
}

type CategoryModeArgs = {
  readonly registry: Registry;
  readonly info: CatalogCategoryInfo;
  readonly rows: readonly NotificationPreferenceRow[];
  readonly policies: readonly NotificationPolicyRow[];
  readonly channel: string;
};

function notificationModes(args: CategoryModeArgs): readonly DeliveryMode[] {
  const { registry, info, rows, policies, channel } = args;
  const collectedHours = collectedMailHoursOf(registry);
  return info.notifications
    .filter(({ entry }) => Object.hasOwn(entry.channels, channel))
    .map(({ name, entry }) =>
      catalogDeliveryMode({
        entry,
        rows,
        policies,
        names: notificationTypeNames(registry, name),
        channelName: channel,
        collectedHours,
        hasInbox: appHasInbox(registry),
      }),
    );
}

// The category's mode on one channel is the weakest of its notifications that may use the channel.
// Marketing is the exception: its switch must not read "off" while one of the mails still goes out,
// otherwise the person cannot switch that one off.
export function effectiveCategoryMode(args: CategoryModeArgs): DeliveryMode {
  const modes = notificationModes(args);
  if (args.info.kind === "marketing") return modes.reduce((a, b) => strongerMode(a, b), "never");
  return weakestMode(modes) ?? "never";
}

/** Marketing with some mails on and others off: taking a choice back must not switch those on. */
export function isPartlyOn(args: CategoryModeArgs): boolean {
  if (args.info.kind !== "marketing") return false;
  const modes = notificationModes(args);
  return modes.includes("never") && modes.some((mode) => mode !== "never");
}

export function categoryTeamDefault(
  info: CatalogCategoryInfo,
  channel: string,
  policies: readonly NotificationPolicyRow[],
): NotificationPolicyRow | undefined {
  const isBoundByTeam = info.notifications.some(
    ({ entry }) => teamDefaultFor(entry, channel, policies) !== undefined,
  );
  if (!isBoundByTeam) return undefined;
  const policy = policies.find((row) => row.category === info.category && row.channel === channel);
  // Stored before the app lost its list, or before this was refused: it sends at once, so say so.
  const cannotWait = policy?.mode === "when-unread" && !info.channels.includes(IN_APP_CHANNEL_NAME);
  return policy !== undefined && cannotWait ? { ...policy, mode: "immediate" } : policy;
}
