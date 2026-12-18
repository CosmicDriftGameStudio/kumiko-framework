import {
  agoText,
  type DeviceRow,
  type DevicesData,
  formatDate,
  formatTime,
  isToday,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ReactNode, useContext } from "react";
import { ActivityIndicator, ScrollView } from "react-native";
import {
  dispatcherErrorText,
  useDispatcher,
  useLocale,
  useQuery,
  useTranslation,
} from "../../index.ts";
import { NativeButton } from "../button.tsx";
import { showNativeConfirm } from "../confirm.ts";
import { Group } from "../home-parts.tsx";
import { useNativeToast } from "../toast.tsx";
import { HasAlarmsContext, useAppName } from "./app-name.tsx";
import { PUSH_HANDLER_SIGN_OUT_DEVICE, PUSH_QUERY_MY_DEVICES } from "./model.ts";
import { openAppNotificationSettings } from "./open-app-settings.ts";
import { DeviceBlock, Note, type StateTone } from "./parts.tsx";
import { testResultOf, useDeviceName } from "./settings-text.ts";

/** Allowed on the device, but the answer to its last test has not come in: the alarm may still not wake anyone. */
function unconfirmedOf(row: DeviceRow): boolean {
  return (
    !row.current &&
    row.notifications === "on" &&
    row.lastTest?.outcome === "accepted" &&
    row.lastTest.answer === null
  );
}

function toneOf(row: DeviceRow): StateTone {
  if (row.kind === "browser" || unconfirmedOf(row)) return "warn";
  if (row.notifications === "on") return "ok";
  return row.notifications === "off_on_device" ? "bad" : "warn";
}

/** "My devices": phones and tablets first, browsers after; the own device leads and has no sign-out. */
export function MyDevicesScreen(): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const toast = useNativeToast();
  const nameOf = useDeviceName();
  const hasAlarms = useContext(HasAlarmsContext);
  const appName = useAppName();
  const devices = useQuery<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
  if (devices.error !== null) {
    return (
      <ScrollView testID="my-devices-error">
        <Note>{dispatcherErrorText(devices.error, t)}</Note>
        <NativeButton variant="secondary" onClick={() => void devices.refetch()}>
          {t("kumiko.native.notifications.retry")}
        </NativeButton>
      </ScrollView>
    );
  }
  if (devices.data === null) {
    return (
      <ActivityIndicator
        testID="my-devices-loading"
        accessibilityLabel={t("kumiko.native.notifications.loading")}
      />
    );
  }
  const now = Temporal.Now.instant();
  const variant = hasAlarms ? "alarm" : "notice";
  const app = appName ?? t("kumiko.native.notifications.thisApp");
  const stateOf = (row: DeviceRow): string | undefined => {
    if (row.kind === "browser") return undefined;
    if (row.notifications === "on") {
      return t(
        `kumiko.native.notifications.device.${variant}.${unconfirmedOf(row) ? "unconfirmed" : "on"}`,
      );
    }
    return row.notifications === "off_on_device"
      ? t(`kumiko.native.notifications.device.${variant}.off`)
      : t("channel-push.devices.stateUnknown");
  };
  // The own device has the button; a device without a known platform gets the neutral sentence.
  const howToSwitchOn = (row: DeviceRow): string | undefined =>
    row.notifications === "off_on_device" && !row.current
      ? t(`kumiko.native.notifications.device.howOn.${row.platform ?? "neutral"}`, { app })
      : undefined;
  const lastActiveOf = (row: DeviceRow): string | undefined => {
    if (row.current) return t("channel-push.devices.thisDevice");
    return row.lastActiveAt === null
      ? undefined
      : t("channel-push.devices.lastActive", { ago: agoText(row.lastActiveAt, now, t, locale) });
  };
  const lastTestOf = (row: DeviceRow): string | undefined => {
    if (row.lastTest?.at == null) return undefined;
    const when = isToday(row.lastTest.at, now)
      ? t("kumiko.native.notifications.todayAt", { time: formatTime(row.lastTest.at, locale) })
      : formatDate(row.lastTest.at, locale);
    return t(`kumiko.native.notifications.device.${variant}.lastTest`, {
      when,
      result: testResultOf(row.lastTest, t),
    });
  };
  const quietLinesOf = (row: DeviceRow): readonly string[] => {
    const lines = [lastActiveOf(row)];
    if (row.kind === "browser")
      lines.push(t(`kumiko.native.notifications.device.${variant}.browser`));
    return lines.filter((line): line is string => line !== undefined);
  };
  const hintLinesOf = (row: DeviceRow): readonly string[] => {
    const lines = unconfirmedOf(row)
      ? [t(`kumiko.native.notifications.device.${variant}.unconfirmedHint`)]
      : [howToSwitchOn(row)];
    if (row.kind === "phone_or_tablet" && !unconfirmedOf(row)) lines.push(lastTestOf(row));
    return lines.filter((line): line is string => line !== undefined);
  };
  const signOut = (row: DeviceRow): void => {
    const name = nameOf(row);
    showNativeConfirm(
      {
        title: t("channel-push.devices.signOutTitle", { name }),
        message: t(`kumiko.native.notifications.signOut.body.${variant}`),
        confirmLabel: t("channel-push.devices.signOut"),
        cancelLabel: t("channel-push.devices.cancel"),
        destructive: true,
        onConfirm: () => {
          void (async () => {
            const result = await dispatcher.write(PUSH_HANDLER_SIGN_OUT_DEVICE, {
              sessionId: row.sessionId,
            });
            if (!result.isSuccess) {
              toast({
                intent: "error",
                title: t("channel-push.devices.signOutFailed", { name }),
                description: dispatcherErrorText(result.error, t),
              });
              return;
            }
            toast({ intent: "success", title: t("channel-push.devices.signOutDone", { name }) });
            await devices.refetch();
          })();
        },
      },
      t,
    );
  };
  const sorted = (rows: readonly DeviceRow[]): readonly DeviceRow[] => [
    ...rows.filter((row) => row.current),
    ...rows.filter((row) => !row.current),
  ];
  const section = (title: string, rows: readonly DeviceRow[]): ReactNode =>
    rows.length === 0 ? null : (
      <Group title={title}>
        {sorted(rows).map((row, index) => (
          <DeviceBlock
            key={row.sessionId}
            testID={`my-device-${row.sessionId}`}
            name={nameOf(row)}
            lines={quietLinesOf(row)}
            state={stateOf(row)}
            stateTone={toneOf(row)}
            hint={hintLinesOf(row)}
            ruled={index > 0}
            action={
              row.current && row.notifications === "off_on_device" ? (
                <NativeButton variant="secondary" onClick={() => openAppNotificationSettings()}>
                  {t("kumiko.native.notifications.openSettings")}
                </NativeButton>
              ) : undefined
            }
            signOut={
              row.current
                ? undefined
                : { label: t("channel-push.devices.signOut"), onPress: () => signOut(row) }
            }
          />
        ))}
      </Group>
    );
  const rows = devices.data.rows;
  if (rows.length === 0) {
    return <Note testID="my-devices-empty">{t("channel-push.devices.empty")}</Note>;
  }
  return (
    <ScrollView testID="my-devices-page" contentInsetAdjustmentBehavior="automatic">
      {section(
        t("kumiko.native.notifications.devicesPhones"),
        rows.filter((row) => row.kind === "phone_or_tablet"),
      )}
      {section(
        t("kumiko.native.notifications.devicesBrowsers"),
        rows.filter((row) => row.kind === "browser"),
      )}
    </ScrollView>
  );
}
