import {
  dispatcherErrorText,
  useDispatcher,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Stack, useToast } from "@cosmicdrift/kumiko-renderer/web";
import {
  alarmsWithPush,
  DEFAULT_QUIET_HOURS,
  hasMessagesThatWait,
  type NotificationSettingsResult,
  type QuietHours,
  quietHoursPayload,
  quietHoursTimeOptions,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useState } from "react";
import { DeliveryHandlers } from "./public-names.ts";

export function QuietHoursSection({
  data,
  refetch,
}: {
  readonly data: NotificationSettingsResult;
  readonly refetch: () => Promise<void>;
}): ReactNode {
  if (data.quietHours === undefined || !hasMessagesThatWait(data)) return null;
  // Where alarms ring at night on purpose, a night window is not offered. One saved earlier
  // stays in force, so it stays visible and can be switched off.
  if (data.quietHours === null && alarmsWithPush(data.categories).length > 0) return null;
  return (
    <QuietHoursControls
      quietHours={data.quietHours}
      timeZone={data.quietHoursTimeZone ?? "UTC"}
      refetch={refetch}
    />
  );
}

function QuietHoursControls({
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
  const { toast } = useToast();
  const { Card, Field, Input, Text } = usePrimitives();
  const [pending, setPending] = useState<{ readonly window: QuietHours | null }>();
  const shown = pending === undefined ? quietHours : pending.window;

  const save = async (window: QuietHours | null): Promise<void> => {
    setPending({ window });
    const result = await dispatcher.write(
      DeliveryHandlers.setQuietHours,
      quietHoursPayload(window),
    );
    await refetch();
    setPending(undefined);
    toast(
      result.isSuccess
        ? { title: t("delivery.settings.savedSingle") }
        : {
            title: t("delivery.settings.saveFailedTitle"),
            description: dispatcherErrorText(result.error, t),
            variant: "bad",
          },
    );
  };

  const timeField = (end: "from" | "to", window: QuietHours): ReactNode => {
    const id = `quiet-hours-${end}`;
    return (
      <Field id={id} label={t(`delivery.settings.quietHours.${end}`)}>
        <Input
          kind="select"
          id={id}
          name={id}
          display="dropdown"
          searchable={false}
          value={window[end]}
          disabled={pending !== undefined}
          options={quietHoursTimeOptions(window[end], window[end === "from" ? "to" : "from"])}
          onChange={(time) => void save({ ...window, [end]: time })}
        />
      </Field>
    );
  };

  return (
    <Card
      testId="delivery-quiet-hours"
      slots={{
        title: t("delivery.settings.quietHours.title"),
        subtitle: t("delivery.settings.quietHours.hint"),
      }}
    >
      <Stack gap="sm">
        <Field id="quiet-hours-on" label={t("delivery.settings.quietHours.switch")}>
          <Input
            kind="boolean"
            id="quiet-hours-on"
            name="quiet-hours-on"
            value={shown !== null}
            disabled={pending !== undefined}
            onChange={(on) => void save(on ? DEFAULT_QUIET_HOURS : null)}
          />
        </Field>
        {shown !== null && (
          <div className="flex flex-wrap gap-4">
            {timeField("from", shown)}
            {timeField("to", shown)}
          </div>
        )}
        <Text variant="muted">
          {t("delivery.settings.quietHours.zone", { zone: timeZone.replaceAll("_", " ") })}
        </Text>
      </Stack>
    </Card>
  );
}
