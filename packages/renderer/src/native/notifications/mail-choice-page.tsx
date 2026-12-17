import {
  type CellEntry,
  type CellView,
  DELIVERY_MODES,
  type DeliveryMode,
  isWeaker,
  MODE_LABEL_KEYS,
  type SettingsCategory,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";
import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { useTranslation } from "../../index.ts";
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

/** The mail choice of one category: right away, only if unread, or never, each with its consequence. */
export function MailChoicePage({
  category,
  entries,
  view,
  pushState,
  busy,
  onPick,
}: {
  readonly category: SettingsCategory;
  readonly entries: readonly CellEntry[];
  readonly view: CellView;
  readonly pushState: PushState;
  readonly busy: boolean;
  readonly onPick: (mode: DeliveryMode) => void;
}): ReactNode {
  const t = useTranslation();
  const whenUnreadPossible = category.whenUnreadChannels.includes(CHANNEL_EMAIL);
  const modeLabel = (mode: DeliveryMode): string => t(MODE_LABEL_KEYS[mode]);
  const { floor } = view;
  const isBelowFloor = (mode: DeliveryMode): boolean => floor !== null && isWeaker(mode, floor);
  const hintOf = (mode: DeliveryMode): string => {
    if (isBelowFloor(mode)) return t("delivery.settings.modeHint.locked");
    if (mode === "immediate") return t("delivery.settings.modeHint.immediate");
    if (mode === "when-unread") {
      return t("delivery.settings.modeHint.whenUnread", { minutes: WHEN_UNREAD_WAIT_MINUTES });
    }
    return t(neverHintKey(pushState));
  };
  // Under a fixed default the weaker options stay in the list, locked, so the person sees why.
  const options = DELIVERY_MODES.filter((mode) => mode !== "when-unread" || whenUnreadPossible).map(
    (mode) => ({
      value: mode,
      label: modeLabel(mode),
      description: hintOf(mode),
      disabled: busy || isBelowFloor(mode),
    }),
  );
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
      <Group title={t("kumiko.native.notifications.mailGroup")}>
        <ChoiceList
          options={options}
          isSelected={(option) => option.value === view.mode}
          onPick={(option) => {
            const picked = DELIVERY_MODES.find((mode) => mode === option.value);
            if (picked !== undefined) onPick(picked);
          }}
        />
      </Group>
      {view.mode === null ? (
        <Note testID="notification-mail-scope">
          {[
            t("kumiko.native.notifications.choice.appliesToAll"),
            ...(entries.some((entry) => entry.state.locked)
              ? [t("kumiko.native.notifications.choice.fixedStays")]
              : []),
          ].join(" ")}
        </Note>
      ) : null}
      {lock === null ? null : <Note testID="notification-mail-lock">{lock}</Note>}
    </ScrollView>
  );
}
