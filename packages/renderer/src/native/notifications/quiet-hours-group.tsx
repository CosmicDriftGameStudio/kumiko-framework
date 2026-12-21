import {
  DEFAULT_QUIET_HOURS,
  type QuietHours,
  quietHoursPayload,
  quietHoursTimeOptions,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useState } from "react";
import { dispatcherErrorText, useDispatcher, useTranslation } from "../../index.ts";
import { Group, Row } from "../home-parts.tsx";
import { ChoicePickerSurface } from "../select-input.tsx";
import { useNativeToast } from "../toast.tsx";
import { DELIVERY_HANDLER_SET_QUIET_HOURS } from "./model.ts";
import { Note, SwitchRow, ValueText } from "./parts.tsx";

type End = "from" | "to";

export function QuietHoursGroup({
  quietHours,
  timeZone,
  refetch,
}: {
  readonly quietHours: QuietHours | null;
  readonly timeZone: string;
  readonly refetch: () => Promise<void>;
}): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const toast = useNativeToast();
  const [pending, setPending] = useState<{ readonly window: QuietHours | null }>();
  const [picking, setPicking] = useState<End>();
  const shown = pending === undefined ? quietHours : pending.window;

  const save = async (window: QuietHours | null): Promise<void> => {
    setPending({ window });
    const result = await dispatcher.write(
      DELIVERY_HANDLER_SET_QUIET_HOURS,
      quietHoursPayload(window),
    );
    await refetch();
    setPending(undefined);
    if (result.isSuccess) {
      toast({ intent: "success", title: t("delivery.settings.savedSingle") });
      return;
    }
    toast({
      intent: "error",
      title: t("delivery.settings.saveFailedTitle"),
      description: dispatcherErrorText(result.error, t),
    });
  };

  const timeRow = (end: End, window: QuietHours): ReactNode => (
    <Row
      testID={`notification-quiet-hours-${end}`}
      label={t(`delivery.settings.quietHours.${end}`)}
      trailing={<ValueText>{window[end]}</ValueText>}
      ruled
      onPress={() => {
        if (pending === undefined) setPicking(end);
      }}
    />
  );

  const note = `${t("delivery.settings.quietHours.hint")} ${t("delivery.settings.quietHours.zone", {
    zone: timeZone.replaceAll("_", " "),
  })}`;

  return (
    <>
      <Group title={t("delivery.settings.quietHours.title")}>
        <SwitchRow
          testID="notification-quiet-hours"
          label={t("delivery.settings.quietHours.switch")}
          value={shown !== null}
          disabled={pending !== undefined}
          ruled={false}
          onChange={(on) => void save(on ? DEFAULT_QUIET_HOURS : null)}
        />
        {shown === null ? null : timeRow("from", shown)}
        {shown === null ? null : timeRow("to", shown)}
      </Group>
      <Note testID="notification-quiet-hours-note">{note}</Note>
      {picking === undefined || shown === null ? null : (
        <ChoicePickerSurface
          open
          title={t(`delivery.settings.quietHours.${picking}`)}
          options={quietHoursTimeOptions(
            shown[picking],
            shown[picking === "from" ? "to" : "from"],
          ).map((time) => ({ value: time, label: time }))}
          isSelected={(option) => option.value === shown[picking]}
          onPick={(option) => {
            setPicking(undefined);
            void save({ ...shown, [picking]: option.value });
          }}
          onClose={() => setPicking(undefined)}
        />
      )}
    </>
  );
}
