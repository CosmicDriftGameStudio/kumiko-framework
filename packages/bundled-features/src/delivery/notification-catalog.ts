import type {
  NotificationCatalogEntry,
  NotificationKind,
  Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";

export const CATEGORY_PREFERENCE_PREFIX = "category:";
export const IN_APP_CHANNEL_NAME = "inApp";

export type CatalogPreferenceVerdict = "open" | "preference_disabled";

export function categoryPreferenceType(category: string): string {
  return `${CATEGORY_PREFERENCE_PREFIX}${category}`;
}

export function categoryOfPreferenceType(notificationType: string): string | undefined {
  return notificationType.startsWith(CATEGORY_PREFERENCE_PREFIX)
    ? notificationType.slice(CATEGORY_PREFERENCE_PREFIX.length)
    : undefined;
}

export function catalogEntryOf(
  registry: Registry,
  notificationType: string,
): NotificationCatalogEntry | undefined {
  return registry.getAllNotifications().get(notificationType)?.catalog;
}

export function kindOfCategory(registry: Registry, category: string): NotificationKind | undefined {
  for (const definition of registry.getAllNotifications().values()) {
    if (definition.catalog?.category === category) return definition.catalog.kind;
  }
  return undefined;
}

export function isChannelAllowedByCatalog(
  entry: NotificationCatalogEntry,
  channel: string,
): boolean {
  return Object.hasOwn(entry.channels, channel);
}

// Only security overrides an opt-out or an address unsubscribe, whatever priority the caller sends.
export function overridesOptOut(entry: NotificationCatalogEntry): boolean {
  return entry.kind === "security";
}

// A notice always reaches the in-app list: opt-outs stored for it are ignored.
export function isInAppNotice(entry: NotificationCatalogEntry, channel: string): boolean {
  return entry.kind === "notice" && channel === IN_APP_CHANNEL_NAME;
}

// Stored rows may sit under the notification name, a former name or its category.
export function preferenceTypeNamesFor(
  names: readonly string[],
  entry: NotificationCatalogEntry | undefined,
): readonly string[] {
  return entry === undefined ? names : [...names, categoryPreferenceType(entry.category)];
}

function disabledByNoneOf(rows: readonly NotificationPreferenceRow[]): boolean {
  return rows.every((row) => row.enabled);
}

// Specificity: exact name (or a former name), then category, then wildcards. A tier without rows
// says nothing and the next tier decides; undefined means no stored preference applies.
function storedChoice(
  rows: readonly NotificationPreferenceRow[],
  names: readonly string[],
  notificationType: string,
  category: string,
  channelName: string,
  wildcardsCount: boolean,
): boolean | undefined {
  const exact = rows.find(
    (row) => row.notificationType === notificationType && row.channel === channelName,
  );
  if (exact) return exact.enabled;
  const formerNames = rows.filter(
    (row) =>
      names.includes(row.notificationType) &&
      row.notificationType !== notificationType &&
      row.channel === channelName,
  );
  if (formerNames.length > 0) return disabledByNoneOf(formerNames);

  const categoryType = categoryPreferenceType(category);
  const categoryExact = rows.find(
    (row) => row.notificationType === categoryType && row.channel === channelName,
  );
  if (categoryExact) return categoryExact.enabled;
  if (!wildcardsCount) return undefined;

  const categoryAllChannels = rows.filter(
    (row) => row.notificationType === categoryType && row.channel === "*",
  );
  if (categoryAllChannels.length > 0) return disabledByNoneOf(categoryAllChannels);

  // A ('*','*') row never matches, so a global row cannot silence everything.
  const wildcards = rows.filter(
    (row) =>
      (row.notificationType === "*" && row.channel === channelName) ||
      (row.channel === "*" && names.includes(row.notificationType)),
  );
  return wildcards.length > 0 ? disabledByNoneOf(wildcards) : undefined;
}

// The gate for one channel of a catalog notification, shared by delivery and the send job.
// `names` is the current name first, then its former names.
export function catalogPreferenceVerdict(args: {
  readonly entry: NotificationCatalogEntry;
  readonly rows: readonly NotificationPreferenceRow[];
  readonly names: readonly string[];
  readonly channelName: string;
}): CatalogPreferenceVerdict {
  const { entry, rows, names, channelName } = args;
  const [notificationType = ""] = names;
  if (overridesOptOut(entry) || isInAppNotice(entry, channelName)) return "open";
  // Consent is exactly this name or exactly this category on exactly this channel, never a wildcard.
  const choice = storedChoice(
    rows,
    names,
    notificationType,
    entry.category,
    channelName,
    entry.kind !== "marketing",
  );
  if (choice !== undefined) return choice ? "open" : "preference_disabled";
  if (entry.kind === "marketing") return "preference_disabled";
  return entry.channels[channelName] === "on" ? "open" : "preference_disabled";
}

export function isExpired(
  entry: NotificationCatalogEntry,
  queuedAtEpochMs: number,
  nowEpochMs: number,
): boolean {
  return queuedAtEpochMs + entry.timeToLiveMinutes * 60_000 < nowEpochMs;
}
