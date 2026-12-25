// Answer types and pure rules of the notification masks (settings, team, device list). The
// server handlers, the web masks and the native masks all read them from here, so a rule
// changes in exactly one place.

import { Temporal } from "./temporal.ts";

export const DELIVERY_MODES = ["immediate", "when-unread", "collected", "never"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export function isDeliveryMode(value: unknown): value is DeliveryMode {
  return DELIVERY_MODES.some((mode) => mode === value);
}

/** Takes the person's own choice back, so later changes of the team default reach them again. */
export const FOLLOW_DEFAULT = "default";
export type RequestedMode = DeliveryMode | typeof FOLLOW_DEFAULT;

/** How long an app notice may stay unread before "only if unread" sends the mail. */
export const WHEN_UNREAD_WAIT_MINUTES = 15;

// Wall-clock times "HH:MM" in the person's time zone; `from` later than `to` crosses midnight.
export type QuietHours = { readonly from: string; readonly to: string };
export const DEFAULT_QUIET_HOURS: QuietHours = { from: "22:00", to: "07:00" };
export const QUIET_HOURS_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const HALF_HOURS: readonly string[] = Array.from(
  { length: 48 },
  (_, step) => `${String(Math.floor(step / 2)).padStart(2, "0")}:${step % 2 === 0 ? "00" : "30"}`,
);

// The times one end of the window offers: half hours plus the stored value, never the other end.
export function quietHoursTimeOptions(current: string, otherEnd: string): readonly string[] {
  const all = HALF_HOURS.includes(current)
    ? HALF_HOURS
    : [...HALF_HOURS, current].sort((a, b) => a.localeCompare(b));
  return all.filter((time) => time !== otherEnd);
}

export function hasMessagesThatWait(data: Pick<NotificationSettingsResult, "categories">): boolean {
  return data.categories.some(({ kind }) => kind === "notice" || kind === "marketing");
}

export function quietHoursPayload(window: QuietHours | null) {
  return window === null ? { enabled: false } : { enabled: true, ...window };
}

const STRENGTH: Readonly<Record<DeliveryMode, number>> = {
  never: 0,
  collected: 1,
  "when-unread": 2,
  immediate: 3,
};

export function strongerMode(a: DeliveryMode, b: DeliveryMode): DeliveryMode {
  return STRENGTH[a] >= STRENGTH[b] ? a : b;
}

export function isWeaker(a: DeliveryMode, b: DeliveryMode): boolean {
  return a !== b && strongerMode(a, b) === b;
}

export const MODE_LABEL_KEYS: Readonly<Record<DeliveryMode, string>> = {
  immediate: "delivery.settings.mode.immediate",
  "when-unread": "delivery.settings.mode.whenUnread",
  collected: "delivery.settings.mode.collected",
  never: "delivery.settings.mode.never",
};

/** Preference type under which a choice for a whole category is stored. */
export function preferenceTypeOfCategory(category: string): string {
  return `category:${category}`;
}

const EMAIL_CHANNEL = "email";
const PUSH_CHANNEL = "push";
const IN_APP_CHANNEL = "inApp";

/** Who set a team default. "removed" covers a deleted or anonymised person and a default without author. */
export type PolicySetter =
  { readonly kind: "person"; readonly displayName: string } | { readonly kind: "removed" };

/** One channel of one category in one tenant. */
export type SettingsChannelState = {
  /** Some notifications of the category are on and others off on this channel. */
  readonly partlyOn?: boolean;
  readonly channel: string;
  /** The person's own choice for the whole category on this channel, null when they never chose. */
  readonly own: DeliveryMode | null;
  /** True when the person chose the category or one of its single notifications on this channel. */
  readonly hasOwnChoice: boolean;
  /** What actually happens: own choice, team default and catalog default combined. */
  readonly effective: DeliveryMode;
  readonly teamDefault: DeliveryMode | null;
  /** True when the team default is a floor the person cannot go below. */
  readonly locked: boolean;
  /** Set whenever a team default exists; the mask names the person only when `locked`. */
  readonly lockedBy: PolicySetter | null;
  /**
   * True when the signed-in person set the team default themselves and still administers that
   * tenant; absent from a server that does not send it.
   */
  readonly lockedByYou?: boolean;
};

export type SettingsTenantState = {
  readonly tenantId: string;
  readonly channels: readonly SettingsChannelState[];
  /** True when mails to the person's own address came back in this tenant and the address is blocked. */
  readonly emailBlocked: boolean;
};

export type SettingsCategory = {
  readonly category: string;
  readonly kind: "notice" | "alarm" | "marketing";
  /** Translation keys; the texts are registered under delivery.category.<id>.label and .hint. */
  readonly labelKey: string;
  readonly hintKey: string;
  /** Channels this category may use, in the order the mask shows them. */
  readonly channels: readonly string[];
  /** Channels on which "only if unread" is possible. */
  readonly whenUnreadChannels: readonly string[];
  /** Channels on which "collected" (one mail at fixed times) is possible. */
  readonly collectedChannels: readonly string[];
  /** At least one notification of the category rings (sound) on the phone. */
  readonly rings: boolean;
  /** One entry per own tenant, in the order of `tenants`; the mask derives "Verschieden" by comparing. */
  readonly perTenant: readonly SettingsTenantState[];
};

export type SecurityCategory = {
  readonly category: string;
  readonly labelKey: string;
  readonly hintKey: string;
};

export type TenantRef = { readonly tenantId: string; readonly tenantName: string };

/** What the app adds to the notification pages (options of the delivery feature). */
export type NotificationPageNotes = {
  /** ISO date from which phone notifications are delivered; until then no page shows a phone switch. */
  readonly pushStartsOn?: string;
  /** Translation key of the one sentence about who gets alarms. */
  readonly audienceNoteKey?: string;
};

/** The start date while phone notifications are not delivered yet, undefined from that day on. */
export function pendingPushStart(
  pushStartsOn: string | undefined,
  now: Temporal.Instant,
): string | undefined {
  if (pushStartsOn === undefined) return undefined;
  return Temporal.PlainDate.compare(localDay(now), Temporal.PlainDate.from(pushStartsOn)) < 0
    ? pushStartsOn
    : undefined;
}

export function withoutPushChannel(category: SettingsCategory): SettingsCategory {
  return { ...category, channels: category.channels.filter((channel) => channel !== PUSH_CHANNEL) };
}

export function alarmsWithPush(
  categories: readonly SettingsCategory[],
): readonly SettingsCategory[] {
  return categories.filter(
    (category) => category.kind === "alarm" && category.channels.includes(PUSH_CHANNEL),
  );
}

/** Whether at least one of these categories still arrives on the channel somewhere. */
export function arrivesOn(categories: readonly SettingsCategory[], channel: string): boolean {
  return categories.some((category) =>
    category.perTenant.some((tenant) =>
      tenant.channels.some((state) => state.channel === channel && state.effective !== "never"),
    ),
  );
}

/** Answer of delivery:query:notification-settings. */
export type NotificationSettingsResult = NotificationPageNotes & {
  readonly currentTenantId: string;
  readonly tenants: readonly TenantRef[];
  readonly categories: readonly SettingsCategory[];
  /** Security categories the person can receive: always sent, shown as their own group "always". */
  readonly always: readonly SecurityCategory[];
  /** Own tenants where mail to the person's address came back; absent from a server that does not send it, then `perTenant` is read. */
  readonly emailBlockedTenantIds?: readonly string[];
  /** Whether the app has the notifications list (channel inApp). Missing counts as yes, for a server that does not send it yet. */
  readonly appHasInbox?: boolean;
  /** The fixed times of the collected email; `nextAtByTenant` maps an own tenant to its next send as an ISO instant. */
  readonly collectedMail: {
    /** Hours 0 to 23 in the time zone of the administration. */
    readonly hours: readonly number[];
    /** ISO instant of the newest collected email sent to this person by each own tenant; a tenant that sent none has no entry. */
    readonly lastAtByTenant: Readonly<Record<string, string>>;
    readonly nextAtByTenant: Readonly<Record<string, string>>;
    /** IANA zone of each own tenant; the send times and "today" are read in it. */
    readonly timeZoneByTenant: Readonly<Record<string, string>>;
  };
  // null = none set; both absent from a server without quiet hours.
  readonly quietHours?: QuietHours | null;
  readonly quietHoursTimeZone?: string;
};

export type PreferenceTenantResult = TenantRef & {
  readonly status: "written" | "locked" | "failed";
  /** Set when `status` is "locked": who set the stronger default. */
  readonly lockedBy?: PolicySetter;
};

/** Answer of delivery:write:set-preference; `results` is only present for scope "all-memberships". */
export type SetPreferenceResult = {
  readonly notificationType: string;
  readonly channel: string;
  /** Absent when the own choice was taken back. */
  readonly enabled?: boolean;
  readonly mode: RequestedMode;
  readonly results?: readonly PreferenceTenantResult[];
};

export type CellEntry = {
  readonly tenant: TenantRef;
  readonly state: SettingsChannelState;
};

/** The administrations in view where mails to the person's own address came back. */
export function tenantsWithBlockedMail(
  data: NotificationSettingsResult,
  tenants: readonly TenantRef[],
): readonly TenantRef[] {
  const blockedIds = new Set(
    data.emailBlockedTenantIds ??
      data.categories.flatMap((category) =>
        category.perTenant.filter((state) => state.emailBlocked).map((state) => state.tenantId),
      ),
  );
  return tenants.filter((tenant) => blockedIds.has(tenant.tenantId));
}

/** The administrations among `tenants` where the person receives this category; a missing one has no row to show or write. */
export function tenantsReceivingCategory(
  category: SettingsCategory,
  tenants: readonly TenantRef[],
): readonly TenantRef[] {
  return tenants.filter((tenant) =>
    category.perTenant.some((candidate) => candidate.tenantId === tenant.tenantId),
  );
}

/** The categories with a row to show for these administrations; marketing is account-wide, so it stays whenever the person receives it anywhere. */
export function categoriesReceivedIn(
  categories: readonly SettingsCategory[],
  tenants: readonly TenantRef[],
): readonly SettingsCategory[] {
  return categories.filter(
    (category) =>
      category.kind === "marketing" || tenantsReceivingCategory(category, tenants).length > 0,
  );
}

export function entriesOf(
  category: SettingsCategory,
  tenants: readonly TenantRef[],
  channel: string,
): readonly CellEntry[] {
  return tenants.flatMap((tenant) => {
    const perTenant = category.perTenant.find(
      (candidate) => candidate.tenantId === tenant.tenantId,
    );
    const state = perTenant?.channels.find((candidate) => candidate.channel === channel);
    return state === undefined ? [] : [{ tenant, state }];
  });
}

export function hasChannel(category: Pick<SettingsCategory, "channels">, channel: string): boolean {
  return category.channels.includes(channel);
}

/** State of the phone for one category: "none" when it has no push channel. */
export type PushState = "off" | "on" | "none";

const CHANNELS_NAMED_IN_HINT: readonly string[] = [EMAIL_CHANNEL, PUSH_CHANNEL, IN_APP_CHANNEL];

/** What choosing Never for the mail means. Only ways this category really uses are named; with one the text does not know (a chat channel) it stays with "No email". */
export function neverMailHintKey(category: SettingsCategory, pushState: PushState): string {
  if (pushState === "on") return "delivery.settings.modeHint.neverPushOn";
  if (category.channels.some((channel) => !CHANNELS_NAMED_IN_HINT.includes(channel))) {
    return "delivery.settings.modeHint.neverMailOnly";
  }
  const isInInbox = hasChannel(category, IN_APP_CHANNEL);
  if (pushState === "off") {
    return isInInbox
      ? "delivery.settings.modeHint.neverPushOff"
      : "delivery.settings.modeHint.neverPushOffNoInbox";
  }
  return isInInbox
    ? "delivery.settings.modeHint.neverAppOnly"
    : "delivery.settings.modeHint.neverNowhere";
}

// Mail-only categories and marketing by mail are plain mail switches; everything with another channel, or a mail that can be collected, is a row with a choice per channel.
export function isInstantCategory(
  category: Pick<SettingsCategory, "channels" | "collectedChannels"> & {
    readonly kind: SettingsCategory["kind"] | "security";
  },
): boolean {
  if (category.kind === "marketing" && hasChannel(category, EMAIL_CHANNEL)) return false;
  return (
    category.channels.some((channel) => channel !== EMAIL_CHANNEL) ||
    category.collectedChannels.includes(EMAIL_CHANNEL)
  );
}

export type CellView = {
  /** One shared value, or null when the chosen workspaces differ. */
  readonly mode: DeliveryMode | null;
  /** Strongest fixed default, only when every chosen workspace has one: nothing below it is choosable. */
  readonly floor: DeliveryMode | null;
};

/** The entries as they will look once `mode` is saved: a team default that is a floor keeps what is stronger. */
export function withOptimisticMode(
  entries: readonly CellEntry[],
  mode: DeliveryMode | undefined,
): readonly CellEntry[] {
  if (mode === undefined) return entries;
  return entries.map((entry) => {
    const { locked, teamDefault } = entry.state;
    const effective = locked && teamDefault !== null ? strongerMode(teamDefault, mode) : mode;
    return { ...entry, state: { ...entry.state, effective } };
  });
}

export function viewOfCell(entries: readonly CellEntry[]): CellView {
  const [first] = entries;
  if (first === undefined) return { mode: null, floor: null };
  const mode = entries.every((entry) => entry.state.effective === first.state.effective)
    ? first.state.effective
    : null;
  const fixedDefaults = entries.flatMap(({ state }) =>
    state.locked && state.teamDefault !== null ? [state.teamDefault] : [],
  );
  const floor =
    fixedDefaults.length === entries.length
      ? fixedDefaults.reduce<DeliveryMode>(
          (strongest, next) => strongerMode(strongest, next),
          "never",
        )
      : null;
  return { mode, floor };
}

/** The team default to name beside a control, or null: it needs a saved default that is not fixed, an own choice, and a value that differs from it in the control's own terms. */
export function teamDefaultBesideOwnChoice(
  entries: readonly CellEntry[],
  isSameValue: (a: DeliveryMode, b: DeliveryMode) => boolean = (a, b) => a === b,
): DeliveryMode | null {
  const teamDefault = entries[0]?.state.teamDefault ?? null;
  if (teamDefault === null) return null;
  const deviates = entries.every(({ state }) => {
    if (state.locked || !state.hasOwnChoice) return false;
    return state.teamDefault === teamDefault && !isSameValue(state.effective, teamDefault);
  });
  return deviates ? teamDefault : null;
}

/** A fixed default below "immediate" still leaves a stronger choice open, so the mask has to say which way is locked. */
export function leavesStrongerChoice(entries: readonly CellEntry[]): boolean {
  return entries.some(
    ({ state }) =>
      state.locked && (state.teamDefault === "when-unread" || state.teamDefault === "collected"),
  );
}

export function isOn(mode: DeliveryMode | null): boolean {
  return mode !== null && mode !== "never";
}

export function writeStatusOf(
  results: readonly PreferenceTenantResult[] | undefined,
  tenants: readonly TenantRef[],
): readonly PreferenceTenantResult[] {
  if (results !== undefined) return results;
  return tenants.map((tenant) => ({ ...tenant, status: "written" as const }));
}

// An own choice under a fixed default never applied; what was in force then is the value to restore.
function previousModeOf(state: SettingsChannelState): RequestedMode {
  const { hasOwnChoice, own, locked, teamDefault, effective, partlyOn } = state;
  // One write cannot restore a mix; off is the side that sends nothing the person had switched off.
  if (partlyOn === true) return "never";
  if (!hasOwnChoice) return FOLLOW_DEFAULT;
  if (own === null) return effective;
  const isBelowFixedDefault = locked && teamDefault !== null && isWeaker(own, teamDefault);
  return isBelowFixedDefault ? effective : own;
}

/** Groups workspaces by the value they had before, so an undo is one write per distinct value. */
export function groupByPreviousMode(
  entries: readonly CellEntry[],
  only: ReadonlySet<string>,
): ReadonlyMap<RequestedMode, readonly string[]> {
  const groups = new Map<RequestedMode, string[]>();
  for (const { tenant, state } of entries) {
    if (!only.has(tenant.tenantId)) continue;
    const previous = previousModeOf(state);
    groups.set(previous, [...(groups.get(previous) ?? []), tenant.tenantId]);
  }
  return groups;
}

// What the device list shows per device. "unknown": a phone or tablet that has not reported yet;
// "not_available": a browser session cannot receive these notifications.
export const PUSH_NOTIFICATION_STATES = [
  "on",
  "off_on_device",
  "unknown",
  "not_available",
] as const;
export type PushNotificationState = (typeof PUSH_NOTIFICATION_STATES)[number];

export type TestOutcome = "accepted" | "rejected" | "too_late";
export type TestAnswer = "rang" | "silent" | "nothing";

/** One row of channel-push:query:my-devices. */
export type DeviceRow = {
  readonly sessionId: string;
  readonly name: string | null;
  readonly kind: "phone_or_tablet" | "browser";
  /** From the device the server has stored; null for a browser and a device that has not reported yet. */
  readonly platform: "ios" | "android" | null;
  readonly current: boolean;
  readonly signedInAt: string | null;
  readonly lastActiveAt: string | null;
  readonly notifications: PushNotificationState;
  readonly lastTest: {
    readonly at: string | null;
    readonly outcome: TestOutcome | null;
    readonly answer: TestAnswer | null;
    readonly answerOpen: boolean;
  } | null;
};

export type DevicesData = {
  readonly rows: readonly DeviceRow[];
  readonly administrationCount: number;
};

function instantOf(value: string | null): Temporal.Instant | null {
  if (value === null) return null;
  try {
    return Temporal.Instant.from(value);
  } catch {
    return null;
  }
}

function localDay(instant: Temporal.Instant): Temporal.PlainDate {
  return instant.toZonedDateTimeISO(Temporal.Now.timeZoneId()).toPlainDate();
}

export function isToday(value: string | null, now: Temporal.Instant): boolean {
  const at = instantOf(value);
  return at !== null && localDay(at).equals(localDay(now));
}

export function hasInstant(value: string | null): boolean {
  return instantOf(value) !== null;
}

export function isWithinMilliseconds(
  value: string | null,
  now: Temporal.Instant,
  windowMs: number,
): boolean {
  const at = instantOf(value);
  return at !== null && now.epochMilliseconds - at.epochMilliseconds < windowMs;
}

export function formatTime(value: string | null, locale: string): string {
  const at = instantOf(value);
  return at === null
    ? ""
    : new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(at.epochMilliseconds);
}

export function formatDate(value: string | null, locale: string): string {
  const at = instantOf(value);
  return at === null
    ? ""
    : new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(
        at.epochMilliseconds,
      );
}

/**
 * "today, 08:12", "yesterday, 17:40" or "{count} days ago" as the person's own translation, empty
 * without a moment. Counted in the device's calendar days, because the list answers "how long
 * unused". The words come from translations and not from Intl.RelativeTimeFormat, which Hermes
 * (the phone apps' JS engine) does not have.
 */
export function agoText(
  value: string | null,
  now: Temporal.Instant,
  t: (key: string, params: { readonly count: number }) => string,
  locale: string,
): string {
  const at = instantOf(value);
  if (at === null) return "";
  const days = Math.max(0, localDay(now).since(localDay(at), { largestUnit: "days" }).days);
  if (days >= 2) return t("channel-push.devices.ago.days", { count: days });
  const word = t(
    days === 0 ? "channel-push.devices.ago.today" : "channel-push.devices.ago.yesterday",
    {
      count: days,
    },
  );
  return `${word}, ${formatTime(value, locale)}`;
}

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string;

// "9:00", not the locale's "09:00": a person reads a clock time out of a sentence, not a column.
function clockText(at: Temporal.Instant, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  })
    .formatToParts(at.epochMilliseconds)
    .map((part) => (part.type === "hour" ? part.value.replace(/^0(?=\d)/, "") : part.value))
    .join("");
}

/** "9:00 and 3:00 PM"-style list of the fixed send times for one sentence; the joining word is the translation `delivery.settings.timesAnd`. */
export function collectedTimesText(hours: readonly number[], locale: string, t: Translate): string {
  // A fixed UTC day, formatted in UTC: the hour is a clock time, not a moment on this device.
  const times = hours.map((hour) =>
    clockText(
      Temporal.Instant.from(`2000-01-01T${String(hour).padStart(2, "0")}:00:00Z`),
      locale,
      "UTC",
    ),
  );
  const last = times.at(-1);
  if (last === undefined) return "";
  if (times.length === 1) return last;
  return `${times.slice(0, -1).join(", ")} ${t("delivery.settings.timesAnd")} ${last}`;
}

/** "today, 3:00 PM", "tomorrow, 9:00 AM", "yesterday, 9:00 AM" or "{date}, {time}"; empty without a valid moment. `timeZone` defaults to the device's. */
export function collectedWhenText(
  value: string | null,
  now: Temporal.Instant,
  locale: string,
  t: Translate,
  timeZone: string = Temporal.Now.timeZoneId(),
): string {
  const at = instantOf(value);
  if (at === null) return "";
  const time = clockText(at, locale, timeZone);
  const days = at
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .since(now.toZonedDateTimeISO(timeZone).toPlainDate(), { largestUnit: "days" }).days;
  if (days === 0) return t("delivery.settings.when.today", { time });
  if (days === 1) return t("delivery.settings.when.tomorrow", { time });
  if (days === -1) return t("delivery.settings.when.yesterday", { time });
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone }).format(
    at.epochMilliseconds,
  );
  return t("delivery.settings.when.other", { date, time });
}

function tenantIdsCollectingMail(data: NotificationSettingsResult): ReadonlySet<string> {
  return new Set(
    data.categories.flatMap((category) =>
      category.perTenant
        .filter((tenantState) =>
          tenantState.channels.some(
            (state) => state.channel === EMAIL_CHANNEL && state.effective === "collected",
          ),
        )
        .map((tenantState) => tenantState.tenantId),
    ),
  );
}

function extremeCollected(
  times: Readonly<Record<string, string>>,
  data: NotificationSettingsResult,
  tenants: readonly TenantRef[],
  pick: (candidate: Temporal.Instant, best: Temporal.Instant) => boolean,
): { readonly at: string; readonly timeZone: string } | null {
  const chosenIn = tenantIdsCollectingMail(data);
  let best: { at: Temporal.Instant; tenantId: string } | null = null;
  for (const tenant of tenants) {
    const at = chosenIn.has(tenant.tenantId) ? instantOf(times[tenant.tenantId] ?? null) : null;
    if (at !== null && (best === null || pick(at, best.at)))
      best = { at, tenantId: tenant.tenantId };
  }
  if (best === null) return null;
  return {
    at: best.at.toString(),
    timeZone: data.collectedMail.timeZoneByTenant[best.tenantId] ?? Temporal.Now.timeZoneId(),
  };
}

/** The newest collected email over the given workspaces in which the person gets "collected" by email, with the zone of the workspace that sent it; null if none went out or none is chosen. */
export function latestCollectedAt(
  data: NotificationSettingsResult,
  tenants: readonly TenantRef[],
): { readonly lastAt: string; readonly timeZone: string } | null {
  const found = extremeCollected(
    data.collectedMail.lastAtByTenant,
    data,
    tenants,
    (candidate, best) => Temporal.Instant.compare(candidate, best) > 0,
  );
  return found === null ? null : { lastAt: found.at, timeZone: found.timeZone };
}

/** The soonest next collected email over the given workspaces in which the person gets "collected" by email, with the zone of that workspace. */
export function earliestCollectedAt(
  data: NotificationSettingsResult,
  tenants: readonly TenantRef[],
): { readonly nextAt: string; readonly timeZone: string } | null {
  const found = extremeCollected(
    data.collectedMail.nextAtByTenant,
    data,
    tenants,
    (candidate, best) => Temporal.Instant.compare(candidate, best) < 0,
  );
  return found === null ? null : { nextAt: found.at, timeZone: found.timeZone };
}

export function preferencePayload({
  category,
  channel,
  mode,
  severalTenants,
  tenantIds,
}: {
  readonly category: string;
  readonly channel: string;
  readonly mode: RequestedMode;
  readonly severalTenants: boolean;
  /** Null: every membership. */
  readonly tenantIds: readonly string[] | null;
}) {
  return {
    notificationType: preferenceTypeOfCategory(category),
    channel,
    mode,
    scope: severalTenants ? ("all-memberships" as const) : ("current" as const),
    ...(severalTenants && tenantIds !== null && { tenantIds }),
  };
}

/** What was saved, what a fixed default kept and what failed, each with the workspaces it concerns. */
export function writeOutcomeText(
  results: readonly PreferenceTenantResult[],
  nameList: (names: readonly string[]) => string,
  t: Translate,
): string {
  const keys = {
    written: "delivery.settings.partialSaved",
    locked: "delivery.settings.partialLocked",
    failed: "delivery.settings.partialFailed",
  } as const;
  return (["written", "locked", "failed"] as const)
    .flatMap((status) => {
      const names = results
        .filter((entry) => entry.status === status)
        .map((entry) => entry.tenantName);
      return names.length === 0 ? [] : [t(keys[status], { names: nameList(names) })];
    })
    .join(" ");
}

export function savedText(affected: readonly TenantRef[], t: Translate): string {
  if (affected.length <= 1) return t("delivery.settings.savedSingle");
  return affected.length === 2
    ? t("delivery.settings.savedBoth")
    : t("delivery.settings.savedAll", { count: affected.length });
}

/** Writes the previous values back, one write per value; stops at the first refused write. */
export async function restoreModes<WriteError>(
  previous: ReadonlyMap<RequestedMode, readonly string[]>,
  write: (
    mode: RequestedMode,
    tenantIds: readonly string[],
  ) => Promise<
    | { readonly isSuccess: true; readonly data: SetPreferenceResult }
    | { readonly isSuccess: false; readonly error: WriteError }
  >,
): Promise<
  | { readonly isSuccess: true; readonly notRestored: readonly PreferenceTenantResult[] }
  | { readonly isSuccess: false; readonly error: WriteError }
> {
  const notRestored: PreferenceTenantResult[] = [];
  for (const [mode, tenantIds] of previous) {
    const result = await write(mode, tenantIds);
    if (!result.isSuccess) return result;
    notRestored.push(...(result.data.results ?? []).filter((entry) => entry.status !== "written"));
  }
  return { isSuccess: true, notRestored };
}

export type TenantLine = { readonly tenantId: string; readonly text: string };

export function personOf(setter: PolicySetter | null): string | undefined {
  return setter?.kind === "person" ? setter.displayName : undefined;
}

/** One line per administration with its value and, for a fixed default, who set it. */
export function differenceLinesOf(
  entries: readonly CellEntry[],
  label: (mode: DeliveryMode) => string,
  t: Translate,
): readonly TenantLine[] {
  const textOf = ({ tenant, state }: CellEntry): string => {
    const params = { workspace: tenant.tenantName, mode: label(state.effective) };
    if (!state.locked) return t("delivery.settings.differLine", params);
    const person = personOf(state.lockedBy);
    return person === undefined
      ? t("delivery.settings.differLineFixed", params)
      : t("delivery.settings.differLineSetBy", { ...params, person });
  };
  return entries.map((entry) => ({ tenantId: entry.tenant.tenantId, text: textOf(entry) }));
}

function lockedByText({ lockedBy, lockedByYou }: CellEntry["state"], t: Translate): string {
  if (lockedByYou === true) return t("delivery.settings.lockedByYou");
  const person = personOf(lockedBy);
  return person === undefined
    ? t("delivery.settings.lockedRemoved")
    : t("delivery.settings.lockedBy", { person });
}

/** Who fixed the value when all administrations agree: `perTenant` with several of them, else only `notes`, which then also say what happens when it is lifted. */
export function lockLinesOf(
  entries: readonly CellEntry[],
  label: (mode: DeliveryMode) => string,
  t: Translate,
): { readonly perTenant: readonly TenantLine[]; readonly notes: readonly string[] } {
  const locked = entries.filter((entry) => entry.state.locked);
  const [firstLocked] = locked;
  if (firstLocked === undefined) return { perTenant: [], notes: [] };
  const stronger = leavesStrongerChoice(entries) ? [t("delivery.settings.lockedUpwards")] : [];
  if (entries.length === 1) {
    const { own, effective } = firstLocked.state;
    const lifted =
      own !== null && own !== effective
        ? [t("delivery.settings.lockedLifted", { mode: label(own) })]
        : [];
    return { perTenant: [], notes: [lockedByText(firstLocked.state, t), ...stronger, ...lifted] };
  }
  const perTenant = locked.map(({ tenant, state }) => {
    const person = personOf(state.lockedBy);
    const text =
      person === undefined
        ? t("delivery.settings.lockedLineFixed", { workspace: tenant.tenantName })
        : t("delivery.settings.lockedLine", { workspace: tenant.tenantName, person });
    return { tenantId: tenant.tenantId, text };
  });
  return { perTenant, notes: stronger };
}
