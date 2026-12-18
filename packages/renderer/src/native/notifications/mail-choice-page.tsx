import {
  type CellEntry,
  type CellView,
  collectedTimesText,
  DELIVERY_MODES,
  type DeliveryMode,
  isWeaker,
  MODE_LABEL_KEYS,
  type SettingsCategory,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";
import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { useLocale, useTranslation } from "../../index.ts";
import { ChoiceList } from "../choice-list.tsx";
import { Group } from "../home-parts.tsx";
import { CHANNEL_EMAIL } from "./model.ts";
import { Note, PlainLine } from "./parts.tsx";
import { currentValueOf, lockNoteOf } from "./settings-text.ts";

export type PushState = "off" | "on" | "none";

function neverHintKey(pushState: PushState): string {
  if (pushState === "off") return "delivery.settings.modeHint.neverPushOff";
  return pushState === "on"
    ? "delivery.settings.modeHint.neverPushOn"
    : "delivery.settings.modeHint.neverAppOnly";
}

/** The mail choice of one category: right away, only if unread, collected into fixed-time mails, or never, each with its consequence. */
export function MailChoicePage({
  category,
  entries,
  view,
  pushState,
  collectedHours,
  busy,
  onPick,
}: {
  readonly category: SettingsCategory;
  readonly entries: readonly CellEntry[];
  readonly view: CellView;
  readonly pushState: PushState;
  /** Hours of the day (0 to 23) at which the collected mail goes out. */
  readonly collectedHours: readonly number[];
  readonly busy: boolean;
  readonly onPick: (mode: DeliveryMode) => void;
}): ReactNode {
  const t = useTranslation();
  const whenUnreadPossible = category.whenUnreadChannels.includes(CHANNEL_EMAIL);
  const collectedPossible = category.collectedChannels.includes(CHANNEL_EMAIL);
  const locale = useLocale().locale();
  const modeLabel = (mode: DeliveryMode): string => t(MODE_LABEL_KEYS[mode]);
  const { floor } = view;
  const isBelowFloor = (mode: DeliveryMode): boolean => floor !== null && isWeaker(mode, floor);
  const hintOf = (mode: DeliveryMode): string => {
    if (isBelowFloor(mode)) return t("delivery.settings.modeHint.locked");
    if (mode === "immediate") return t("delivery.settings.modeHint.immediate");
    if (mode === "when-unread") {
      return t("delivery.settings.modeHint.whenUnread", { minutes: WHEN_UNREAD_WAIT_MINUTES });
    }
    if (mode === "collected") {
      return t("delivery.settings.modeHint.collected", {
        times: collectedTimesText(collectedHours, locale, t),
      });
    }
    return t(neverHintKey(pushState));
  };
  // Under a fixed default the weaker options stay in the list, locked, so the person sees why.
  const options = DELIVERY_MODES.filter(
    (mode) =>
      (mode !== "when-unread" || whenUnreadPossible) && (mode !== "collected" || collectedPossible),
  ).map((mode) => ({
    value: mode,
    label: modeLabel(mode),
    description: hintOf(mode),
    disabled: busy || isBelowFloor(mode),
  }));
  const lock = view.mode === null ? null : lockNoteOf(entries, modeLabel, t);
  return (
    <ScrollView testID="notification-mail-choice" contentInsetAdjustmentBehavior="automatic">
      {view.mode === null ? (
        <Group title={t("kumiko.native.notifications.choice.differsHead")}>
          {entries.map((entry, index) => (
            <PlainLine
              key={entry.tenant.tenantId}
              testID={`notification-mail-now-${entry.tenant.tenantId}`}
              name={entry.tenant.tenantName}
              subtitle={currentValueOf(entry.state, modeLabel, t)}
              ruled={index > 0}
            />
          ))}
        </Group>
      ) : null}
      <Group
        title={t(
          view.mode === null
            ? "kumiko.native.notifications.choice.appliesToAll"
            : "kumiko.native.notifications.mailGroup",
        )}
      >
        <ChoiceList
          options={options}
          isSelected={(option) => option.value === view.mode}
          onPick={(option) => {
            const picked = DELIVERY_MODES.find((mode) => mode === option.value);
            if (picked !== undefined) onPick(picked);
          }}
        />
      </Group>
      {view.mode === null && entries.some((entry) => entry.state.locked) ? (
        <Note testID="notification-mail-fixed">
          {t("kumiko.native.notifications.choice.fixedStays")}
        </Note>
      ) : null}
      {lock === null ? null : <Note testID="notification-mail-lock">{lock}</Note>}
    </ScrollView>
  );
}
