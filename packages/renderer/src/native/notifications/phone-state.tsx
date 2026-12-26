import {
  alarmsWithPush,
  arrivesOn,
  type DeliveryMode,
  type DevicesData,
  formatDate,
  type SettingsCategory,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useState } from "react";
import { useDispatcher, useLocale, useTranslation } from "../../index.ts";
import { useAccount } from "../account-context.ts";
import { NativeButton } from "../button.tsx";
import { REGISTER_DEVICE_HANDLER } from "../push.tsx";
import { useSystemControls } from "../system-controls.ts";
import { breakableTitle } from "../title-lines.ts";
import { useAppName } from "./app-name.tsx";
import { CHANNEL_EMAIL, CHANNEL_PUSH, currentDeviceOf } from "./model.ts";
import { openAppNotificationSettings } from "./open-app-settings.ts";
import { Actions, PageTitle } from "./parts.tsx";

/** The top of the settings page: whether an alarm reaches this phone, and the one button that fixes it. */
export function PhoneStateBox({
  categories,
  devices,
  pendingStart,
  save,
  refetchDevices,
}: {
  readonly categories: readonly SettingsCategory[];
  readonly devices: DevicesData | null;
  readonly pendingStart: string | undefined;
  readonly save: (category: SettingsCategory, channel: string, mode: DeliveryMode) => Promise<void>;
  readonly refetchDevices: () => Promise<void>;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const { push } = useSystemControls();
  const email = useAccount()?.user.email?.trim() ?? "";
  const app = useAppName() ?? t("kumiko.native.notifications.thisApp");
  const [signingUp, setSigningUp] = useState(false);
  const [signUpFailed, setSignUpFailed] = useState(false);
  const alarms = alarmsWithPush(categories);
  if (alarms.length === 0 || devices === null) return null;
  const own = currentDeviceOf(devices.rows);

  async function signUp(): Promise<void> {
    if (push === undefined) return;
    setSigningUp(true);
    setSignUpFailed(false);
    try {
      if (!(await push.requestPermission())) {
        openAppNotificationSettings();
        return;
      }
      const device = await push.getDeviceToken();
      const result =
        device === undefined
          ? undefined
          : await dispatcher.write(REGISTER_DEVICE_HANDLER, {
              platform: device.platform,
              token: device.token,
              permission: "granted",
            });
      if (result?.isSuccess !== true) setSignUpFailed(true);
      else await refetchDevices();
    } catch {
      setSignUpFailed(true);
    } finally {
      setSigningUp(false);
    }
  }

  const box = (title: string, lead: string, button?: { label: string; onClick: () => void }) => (
    <>
      <PageTitle title={title} lead={lead} />
      {button === undefined ? null : (
        <Actions>
          <NativeButton variant="primary" width="full" loading={signingUp} onClick={button.onClick}>
            {button.label}
          </NativeButton>
        </Actions>
      )}
    </>
  );

  if (pendingStart !== undefined) {
    const from = t("kumiko.native.notifications.state.from", {
      // "20." and "January" stay on one line.
      date: formatDate(`${pendingStart}T12:00:00Z`, locale).replaceAll(" ", "\u00a0"),
    });
    const byEmail = arrivesOn(alarms, CHANNEL_EMAIL);
    const lead = [
      ...(byEmail && email !== ""
        ? [t("kumiko.native.notifications.state.mailTo", { email: breakableTitle(email) })]
        : []),
      from,
      ...(own?.notifications === "on" ? [t("kumiko.native.notifications.state.signedUp")] : []),
    ];
    return box(
      t(byEmail ? "delivery.alarmState.emailTitle" : "delivery.alarmState.noneTitle"),
      lead.join(" "),
    );
  }
  const silent = t("kumiko.native.notifications.state.silent");
  if (own?.notifications === "off_on_device") {
    return box(silent, t("kumiko.native.notifications.state.off", { app }), {
      label: t("kumiko.native.notifications.openSettings"),
      onClick: openAppNotificationSettings,
    });
  }
  if (own === undefined || own.notifications !== "on") {
    return box(
      silent,
      t(
        signUpFailed
          ? "kumiko.native.notifications.state.signUpFailed"
          : "kumiko.native.notifications.state.notSignedUp",
      ),
      push === undefined
        ? undefined
        : { label: t("kumiko.native.notifications.state.signUp"), onClick: () => void signUp() },
    );
  }
  if (!arrivesOn(alarms, CHANNEL_PUSH)) {
    return box(silent, t("kumiko.native.notifications.state.switchedOff"), {
      label: t("kumiko.native.notifications.state.switchOn"),
      onClick: () => {
        for (const category of alarms) void save(category, CHANNEL_PUSH, "immediate");
      },
    });
  }
  return box(
    t("kumiko.native.notifications.state.ready"),
    t("kumiko.native.notifications.state.readyLead"),
  );
}
