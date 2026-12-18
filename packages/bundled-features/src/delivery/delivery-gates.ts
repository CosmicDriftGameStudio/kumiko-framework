import type {
  NotificationTemplateContext,
  NotifyPriority,
  Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import type { SubstituteCopy } from "./absence-substitutes.ts";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";
import { hasExplicitOptIn, isChannelEnabledByPreferences } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";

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

export function onBehalfTitle(
  speaker: NotificationTemplateContext,
  onBehalf: SubstituteCopy,
  title: string,
): string {
  const prefix =
    onBehalf.absentNames.length === 0
      ? speaker.t("delivery.absence.titleNoName")
      : speaker.t("delivery.absence.titleFor", { name: onBehalf.absentNames.join(", ") });
  return `${prefix}: ${title}`;
}
