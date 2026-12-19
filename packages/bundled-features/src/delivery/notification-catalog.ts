import type {
  NotificationCatalogEntry,
  NotificationKind,
  NotifyPriority,
  Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  type DeliveryMode,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { DEFAULT_PROOF_KEEP_DAYS, EMAIL_CHANNEL_NAME } from "./constants.ts";
import type { NotificationPolicyRow } from "./db/queries/policies.ts";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";
import {
  effectiveDeliveryMode,
  modeOfPreference,
  type TeamDefault,
  weakestMode,
} from "./effective-delivery-mode.ts";
import { resolveDefaultForRoles } from "./role-default.ts";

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

export function entriesOfCategory(
  registry: Registry,
  category: string,
): readonly NotificationCatalogEntry[] {
  const entries: NotificationCatalogEntry[] = [];
  for (const definition of registry.getAllNotifications().values()) {
    if (definition.catalog?.category === category) entries.push(definition.catalog);
  }
  return entries;
}

// An "address" entry never asks a setting; an "operator" entry matters only to a SystemAdmin.
export function isMemberEntry(entry: NotificationCatalogEntry): boolean {
  return entry.audience === undefined;
}

export function isSettingsEntryFor(entry: NotificationCatalogEntry, isOperator: boolean): boolean {
  return isMemberEntry(entry) || (entry.audience === "operator" && isOperator);
}

export function isEntryReachableWithRoles(
  entry: NotificationCatalogEntry,
  memberRoles: readonly string[],
): boolean {
  return (
    entry.recipientRoles === undefined ||
    entry.recipientRoles.some((role) => memberRoles.includes(role))
  );
}

export function isChannelAllowedByCatalog(
  entry: NotificationCatalogEntry,
  channel: string,
): boolean {
  return Object.hasOwn(entry.channels, channel);
}

// Undefined for a notification that keeps no proof.
export function proofKeepDaysOf(entry: NotificationCatalogEntry): number | undefined {
  if (entry.proof === undefined) return undefined;
  return entry.proof.keepDays ?? DEFAULT_PROOF_KEEP_DAYS;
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

type ModeRow = NotificationPreferenceRow;

function weakestOf(rows: readonly ModeRow[]): DeliveryMode | undefined {
  return weakestMode(rows.map(modeOfPreference));
}

const isOff = (row: ModeRow) => !row.enabled;

// Specificity: an exact (name, channel) row, a former name, a switched-off (name, "*") row, then
// the category, then wildcards. A tier without rows says nothing and the next tier decides;
// undefined means no stored preference applies. For marketing a category consent also yields to
// any switched-off wildcard that matches, and wildcards never consent.
function storedChoice(
  rows: readonly ModeRow[],
  names: readonly string[],
  notificationType: string,
  category: string,
  channelName: string,
  isMarketing: boolean,
): DeliveryMode | undefined {
  const exact = rows.find(
    (row) => row.notificationType === notificationType && row.channel === channelName,
  );
  if (exact) return modeOfPreference(exact);
  const formerNames = rows.filter(
    (row) =>
      names.includes(row.notificationType) &&
      row.notificationType !== notificationType &&
      row.channel === channelName,
  );
  if (formerNames.length > 0) return weakestOf(formerNames);
  const nameOnEveryChannel = rows.filter(
    (row) => row.channel === "*" && names.includes(row.notificationType),
  );
  if (nameOnEveryChannel.some(isOff)) return "never";

  const categoryType = categoryPreferenceType(category);
  const categoryExact = rows.find(
    (row) => row.notificationType === categoryType && row.channel === channelName,
  );
  const categoryOnEveryChannel = rows.filter(
    (row) => row.notificationType === categoryType && row.channel === "*",
  );
  // A ('*','*') row never matches, so a global row cannot silence everything.
  const channelForEveryName = rows.filter(
    (row) => row.notificationType === "*" && row.channel === channelName,
  );
  if (isMarketing) {
    const wildcardSwitchedOff = [
      ...nameOnEveryChannel,
      ...categoryOnEveryChannel,
      ...channelForEveryName,
    ].some(isOff);
    if (categoryExact === undefined) return undefined;
    return wildcardSwitchedOff ? "never" : modeOfPreference(categoryExact);
  }
  if (categoryExact) return modeOfPreference(categoryExact);
  if (categoryOnEveryChannel.length > 0) return weakestOf(categoryOnEveryChannel);
  const wildcards = [...channelForEveryName, ...nameOnEveryChannel];
  return wildcards.length > 0 ? weakestOf(wildcards) : undefined;
}

function catalogDefaultMode(entry: NotificationCatalogEntry, channelName: string): DeliveryMode {
  if (entry.kind === "marketing") return "never";
  return entry.channels[channelName] === "on" ? "immediate" : "never";
}

// Waiting for a read needs a message in the app to read, the mail channel to hold back, and a
// lifetime longer than the wait: otherwise the mail would expire unsent.
export function supportsWhenUnread(entry: NotificationCatalogEntry, channelName: string): boolean {
  return (
    channelName === EMAIL_CHANNEL_NAME &&
    entry.kind !== "security" &&
    entry.timeToLiveMinutes > WHEN_UNREAD_WAIT_MINUTES &&
    isChannelAllowedByCatalog(entry, IN_APP_CHANNEL_NAME)
  );
}

// A notice must outlive the longest gap between two collection times plus a safety margin, or it
// would expire inside the queue; urgent kinds are never collected.
const COLLECTED_SAFETY_MARGIN_MINUTES = 2 * 60;

export function collectedMinLifetimeMinutes(hours: readonly number[]): number {
  const sorted = [...new Set(hours)].sort((a, b) => a - b);
  const gaps = sorted.map((hour, index) => {
    const next = sorted[index + 1] ?? (sorted[0] ?? hour) + 24;
    return next - hour;
  });
  return Math.max(...gaps) * 60 + COLLECTED_SAFETY_MARGIN_MINUTES;
}

export function supportsCollected(
  entry: NotificationCatalogEntry,
  channelName: string,
  hours: readonly number[],
): boolean {
  return (
    hours.length > 0 &&
    channelName === EMAIL_CHANNEL_NAME &&
    entry.kind === "notice" &&
    entry.proof === undefined &&
    // Where the mask shows a per-channel row with mail: a mail channel next to another channel.
    Object.keys(entry.channels).includes(EMAIL_CHANNEL_NAME) &&
    Object.keys(entry.channels).some((channel) => channel !== EMAIL_CHANNEL_NAME) &&
    entry.timeToLiveMinutes >= collectedMinLifetimeMinutes(hours)
  );
}

// Team defaults exist for the mail channel of notices and alarms to members only: for other mails
// nobody can set or lift one, so a default stored earlier must not act on them.
export function teamDefaultFor(
  entry: NotificationCatalogEntry,
  channelName: string,
  policies: readonly NotificationPolicyRow[],
): TeamDefault | undefined {
  if (
    channelName !== EMAIL_CHANNEL_NAME ||
    (entry.kind !== "notice" && entry.kind !== "alarm") ||
    !isMemberEntry(entry)
  ) {
    return undefined;
  }
  const policy = resolveDefaultForRoles(policies, entry.category, channelName, []);
  return policy === undefined ? undefined : { mode: policy.mode, locked: policy.locked };
}

// The effective mode of one channel of a catalog notification, shared by delivery, the send job
// and the settings views. `names` is the current name first, then its former names.
export function catalogDeliveryMode(args: {
  readonly entry: NotificationCatalogEntry;
  readonly rows: readonly NotificationPreferenceRow[];
  readonly policies: readonly NotificationPolicyRow[];
  readonly names: readonly string[];
  readonly channelName: string;
  // The hours the app collects at: they decide whether the notification can wait for a mail at all.
  readonly collectedHours: readonly number[];
  // Without a list in the app nothing can be read there, so a mail never waits for it.
  readonly hasInbox: boolean;
  // A critical mail goes out at once, whatever collected mode its category is in.
  readonly priority?: NotifyPriority;
}): DeliveryMode {
  const { entry, rows, policies, names, channelName } = args;
  const [notificationType = ""] = names;
  if (overridesOptOut(entry) || isInAppNotice(entry, channelName)) return "immediate";
  // Consent is exactly this name or exactly this category on exactly this channel, never a wildcard.
  const mode = effectiveDeliveryMode({
    own: storedChoice(
      rows,
      names,
      notificationType,
      entry.category,
      channelName,
      entry.kind === "marketing",
    ),
    teamDefault: teamDefaultFor(entry, channelName, policies),
    catalog: catalogDefaultMode(entry, channelName),
  });
  if (mode === "when-unread" && !(args.hasInbox && supportsWhenUnread(entry, channelName))) {
    return "immediate";
  }
  if (
    mode === "collected" &&
    (!supportsCollected(entry, channelName, args.collectedHours) || args.priority === "critical")
  ) {
    return "immediate";
  }
  return mode;
}

export function catalogPreferenceVerdict(args: {
  readonly entry: NotificationCatalogEntry;
  readonly rows: readonly NotificationPreferenceRow[];
  readonly policies: readonly NotificationPolicyRow[];
  readonly names: readonly string[];
  readonly channelName: string;
  readonly collectedHours: readonly number[];
  readonly hasInbox: boolean;
}): CatalogPreferenceVerdict {
  return catalogDeliveryMode(args) === "never" ? "preference_disabled" : "open";
}

export function isExpired(
  entry: NotificationCatalogEntry,
  queuedAtEpochMs: number,
  nowEpochMs: number,
): boolean {
  return queuedAtEpochMs + entry.timeToLiveMinutes * 60_000 < nowEpochMs;
}
