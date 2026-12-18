import type {
  NotificationTemplateContext,
  NotifyPriority,
  Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import type { SubstituteCopy } from "./absence-substitutes.ts";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";
import {
  SUBSTITUTE_NAMES_DATA_KEY,
  SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY,
} from "./mail-footer-note.ts";
import { hasExplicitOptIn, isChannelEnabledByPreferences } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import type { ChannelMessage } from "./types.ts";

export type ChannelGate =
  "open" | "channel_not_allowed" | "channel_disabled" | "preference_disabled" | "rate_limited";

export function uncatalogedPreferenceVerdict(
  registry: Registry,
  rows: readonly NotificationPreferenceRow[],
  notificationType: string,
  channelName: string,
  priority: NotifyPriority,
): "open" | "preference_disabled" {
  // Consent is not a preference: critical priority cannot send marketing without opt-in.
  if (
    registry.getAllNotifications().get(notificationType)?.requiresOptIn === true &&
    !hasExplicitOptIn(registry, rows, notificationType, channelName)
  ) {
    return "preference_disabled";
  }
  // Critical priority skips the preference check
  if (
    priority !== "critical" &&
    !isChannelEnabledByPreferences(
      rows,
      notificationTypeNames(registry, notificationType),
      notificationType,
      channelName,
    )
  ) {
    return "preference_disabled";
  }
  return "open";
}

function onBehalfLabel(speaker: NotificationTemplateContext, onBehalf: SubstituteCopy): string {
  return onBehalf.absentNames.length === 0
    ? speaker.t("delivery.absence.titleNoName")
    : speaker.t("delivery.absence.titleFor", { name: onBehalf.absentNames.join(", ") });
}

export function onBehalfTitle(
  speaker: NotificationTemplateContext,
  onBehalf: SubstituteCopy,
  title: string,
): string {
  return `${onBehalfLabel(speaker, onBehalf)}: ${title}`;
}

// A mail subject comes from the template, not from the message title: the prefix and the names
// travel in the data and are applied at render time. Control characters in a name would otherwise
// split the header, so they become spaces here.
export function onBehalfMessage(
  speaker: NotificationTemplateContext,
  onBehalf: SubstituteCopy,
  message: ChannelMessage,
  isMail: boolean,
): ChannelMessage {
  const titled = { ...message, title: onBehalfTitle(speaker, onBehalf, message.title) };
  if (!isMail) return titled;
  // The copy gets its own unsubscribe link only for its own notifications, never for this mail.
  const { unsubscribeUrl: _own, ...data } = message.data ?? {};
  return {
    ...titled,
    data: {
      ...data,
      [SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY]: withoutControlCharacters(
        onBehalfLabel(speaker, onBehalf),
      ),
      [SUBSTITUTE_NAMES_DATA_KEY]: withoutControlCharacters(onBehalf.absentNames.join(", ")),
    },
  };
}

function withoutControlCharacters(text: string): string {
  return Array.from(text, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch))
    .join("")
    .replace(/ {2,}/g, " ")
    .trim();
}
